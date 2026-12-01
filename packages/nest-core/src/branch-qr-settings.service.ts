import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, eq } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { AuditLogService } from "./audit-log.service.js";
import { DATABASE } from "./db.module.js";

export interface BranchQrSettingsRecord {
  id: string;
  branchId: string;
  qrOrderActorUserId: string | null;
  requireCashierApproval: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface GetBranchQrSettingsParams {
  restaurantId: string;
  branchId: string;
}

export interface SetQrOrderActorParams {
  restaurantId: string;
  actorUserId: string;
  branchId: string;
  qrOrderActorUserId: string;
}

export interface SetQrApprovalRequiredParams {
  restaurantId: string;
  actorUserId: string;
  branchId: string;
  requireCashierApproval: boolean;
}

const BRANCH_NOT_FOUND = "Branch not found";
const USER_NOT_FOUND = "User not found";

/**
 * P4-01: which staff member a branch's QR-placed orders are attributed to
 * — see branch-qr-settings.ts's own docs for why this is a separate table
 * rather than a column on `branches` itself. `get` returning null (no row
 * yet) means QR ordering simply isn't configured for this branch —
 * QrOrderingService treats that as "reject the order," never a guess.
 */
@Injectable()
export class BranchQrSettingsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly auditLogService: AuditLogService,
  ) {}

  async get(params: GetBranchQrSettingsParams): Promise<BranchQrSettingsRecord | null> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const rows = await tx.select().from(schema.branchQrSettings).where(eq(schema.branchQrSettings.branchId, params.branchId));
      return rows[0] ?? null;
    });
  }

  async setQrOrderActor(params: SetQrOrderActorParams): Promise<BranchQrSettingsRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const branchRows = await tx.select({ id: schema.branches.id }).from(schema.branches).where(eq(schema.branches.id, params.branchId));
      if (!branchRows[0]) throw new NotFoundException(BRANCH_NOT_FOUND);

      const userRows = await tx
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(and(eq(schema.users.id, params.qrOrderActorUserId), eq(schema.users.restaurantId, params.restaurantId)));
      if (!userRows[0]) throw new NotFoundException(USER_NOT_FOUND);

      const rows = await tx
        .insert(schema.branchQrSettings)
        .values({ restaurantId: params.restaurantId, branchId: params.branchId, qrOrderActorUserId: params.qrOrderActorUserId })
        .onConflictDoUpdate({
          target: schema.branchQrSettings.branchId,
          set: { qrOrderActorUserId: params.qrOrderActorUserId, updatedAt: new Date() },
        })
        .returning();
      const settings = rows[0];
      if (!settings) throw new Error("setQrOrderActor: upsert returned no row");

      await this.auditLogService.record(
        {
          restaurantId: params.restaurantId,
          branchId: params.branchId,
          actorUserId: params.actorUserId,
          action: "branch_qr_settings.actor_set",
          targetType: "branch_qr_settings",
          targetId: settings.id,
          metadata: { qrOrderActorUserId: params.qrOrderActorUserId },
        },
        tx,
      );
      return settings;
    });
  }

  /** Same upsert shape as setQrOrderActor, but a branch that's never configured anything still gets a real row here (the column's own `true` default), rather than needing a row to exist just to mean "required." */
  async setApprovalRequired(params: SetQrApprovalRequiredParams): Promise<BranchQrSettingsRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const branchRows = await tx.select({ id: schema.branches.id }).from(schema.branches).where(eq(schema.branches.id, params.branchId));
      if (!branchRows[0]) throw new NotFoundException(BRANCH_NOT_FOUND);

      const rows = await tx
        .insert(schema.branchQrSettings)
        .values({ restaurantId: params.restaurantId, branchId: params.branchId, requireCashierApproval: params.requireCashierApproval })
        .onConflictDoUpdate({
          target: schema.branchQrSettings.branchId,
          set: { requireCashierApproval: params.requireCashierApproval, updatedAt: new Date() },
        })
        .returning();
      const settings = rows[0];
      if (!settings) throw new Error("setApprovalRequired: upsert returned no row");

      await this.auditLogService.record(
        {
          restaurantId: params.restaurantId,
          branchId: params.branchId,
          actorUserId: params.actorUserId,
          action: params.requireCashierApproval ? "branch_qr_settings.approval_required_on" : "branch_qr_settings.approval_required_off",
          targetType: "branch_qr_settings",
          targetId: settings.id,
        },
        tx,
      );
      return settings;
    });
  }
}
