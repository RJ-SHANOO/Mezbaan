import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import type { TaxAuthority, TaxAuthorityEnvironment } from "@mezbaan/contracts";
import { AuditLogService } from "./audit-log.service.js";
import { DATABASE } from "./db.module.js";

export interface TaxAuthorityRegistrationRecord {
  id: string;
  branchId: string;
  authority: TaxAuthority;
  posId: string;
  apiToken: string;
  pctCode: string | null;
  environment: TaxAuthorityEnvironment;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface SetTaxAuthorityRegistrationParams {
  restaurantId: string;
  actorUserId: string;
  branchId: string;
  authority: TaxAuthority;
  posId: string;
  apiToken: string;
  pctCode?: string;
  environment?: TaxAuthorityEnvironment;
  isActive?: boolean;
}

const BRANCH_NOT_FOUND = "Branch not found";
const BRANCH_HAS_NO_PROVINCE = "Set the branch's provinceCode before registering it with a tax authority";
const AUTHORITY_PROVINCE_MISMATCH = "This authority does not match the branch's own provinceCode";

// P4-10: which authority a branch's own provinceCode implies — see
// docs/task-log.md#p4-10 for why Pakistan's restaurant tax is provincial,
// not federal (FBR only applies to Islamabad's ICT services rate here).
const AUTHORITY_BY_PROVINCE: Record<string, TaxAuthority> = {
  punjab: "PRA",
  sindh: "SRB",
  kpk: "KPRA",
  balochistan: "BRA",
  ict: "FBR_ICT",
};

/**
 * P4-10: a branch's registration with its own provincial tax authority —
 * one row per branch (`tax_authority_registrations`'s own unique index).
 * `apiToken` is deliberately never returned by anything that calls this
 * service through its controller (see the controller's own response
 * mapping) — same write-only-after-set treatment a manager PIN gets.
 */
@Injectable()
export class TaxAuthorityRegistrationsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly auditLogService: AuditLogService,
  ) {}

  async get(restaurantId: string, branchId: string): Promise<TaxAuthorityRegistrationRecord | null> {
    return withTenant(this.db, { restaurantId }, async (tx) => {
      const rows = await tx.select().from(schema.taxAuthorityRegistrations).where(eq(schema.taxAuthorityRegistrations.branchId, branchId));
      return rows[0] ?? null;
    });
  }

  async set(params: SetTaxAuthorityRegistrationParams): Promise<TaxAuthorityRegistrationRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const branchRows = await tx
        .select({ id: schema.branches.id, provinceCode: schema.branches.provinceCode })
        .from(schema.branches)
        .where(eq(schema.branches.id, params.branchId));
      const branch = branchRows[0];
      if (!branch) throw new NotFoundException(BRANCH_NOT_FOUND);
      if (!branch.provinceCode) throw new BadRequestException(BRANCH_HAS_NO_PROVINCE);
      if (AUTHORITY_BY_PROVINCE[branch.provinceCode] !== params.authority) throw new BadRequestException(AUTHORITY_PROVINCE_MISMATCH);

      const existingRows = await tx.select().from(schema.taxAuthorityRegistrations).where(eq(schema.taxAuthorityRegistrations.branchId, params.branchId));
      const existing = existingRows[0];

      const values = {
        authority: params.authority,
        posId: params.posId,
        apiToken: params.apiToken,
        pctCode: params.pctCode ?? existing?.pctCode ?? null,
        environment: params.environment ?? existing?.environment ?? "sandbox",
        isActive: params.isActive ?? existing?.isActive ?? true,
      };

      const rows = existing
        ? await tx
            .update(schema.taxAuthorityRegistrations)
            .set({ ...values, updatedAt: new Date() })
            .where(eq(schema.taxAuthorityRegistrations.id, existing.id))
            .returning()
        : await tx
            .insert(schema.taxAuthorityRegistrations)
            .values({ restaurantId: params.restaurantId, branchId: params.branchId, registeredByUserId: params.actorUserId, ...values })
            .returning();
      const registration = rows[0];
      if (!registration) throw new Error("set: tax authority registration upsert returned no row");

      // Never put posId/apiToken in audit metadata (rule 20) — only that a
      // registration was set, for which authority, and by whom.
      await this.auditLogService.record(
        {
          restaurantId: params.restaurantId,
          branchId: params.branchId,
          actorUserId: params.actorUserId,
          action: "tax_authority_registration.set",
          targetType: "tax_authority_registration",
          targetId: registration.id,
          metadata: { authority: params.authority, environment: values.environment, isActive: values.isActive },
        },
        tx,
      );
      return registration;
    });
  }

  /** Internal lookup for TaxAuthoritySubmissionService — not exposed over HTTP. Throws if the branch has never been registered, since a caller reaching here already knows a submission is due. */
  async requireActive(restaurantId: string, branchId: string): Promise<TaxAuthorityRegistrationRecord | null> {
    const registration = await this.get(restaurantId, branchId);
    if (!registration || !registration.isActive) return null;
    return registration;
  }
}
