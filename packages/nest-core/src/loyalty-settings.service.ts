import { Inject, Injectable } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { AuditLogService } from "./audit-log.service.js";
import { DATABASE } from "./db.module.js";

export interface LoyaltySettingsRecord {
  isEnabled: boolean;
  earnRateMinorPerPoint: bigint;
  redemptionValueMinorPerPoint: bigint;
  updatedAt: Date;
}

export interface SetLoyaltySettingsParams {
  restaurantId: string;
  actorUserId: string;
  isEnabled?: boolean;
  earnRateMinorPerPoint?: bigint;
  redemptionValueMinorPerPoint?: bigint;
}

const DEFAULTS: LoyaltySettingsRecord = {
  isEnabled: false,
  earnRateMinorPerPoint: 100n,
  redemptionValueMinorPerPoint: 100n,
  updatedAt: new Date(0),
};

/**
 * P4-04: whether the optional loyalty program is on, and its two rates —
 * same one-row-per-restaurant "settings value, not a historical record"
 * get/set shape as ReceiptSettingsService. A restaurant that hasn't
 * configured this yet gets `isEnabled: false`, same "unconfigured means the
 * safer/off state" convention as discount/wastage limits.
 */
@Injectable()
export class LoyaltySettingsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly auditLogService: AuditLogService,
  ) {}

  async get(restaurantId: string): Promise<LoyaltySettingsRecord> {
    return withTenant(this.db, { restaurantId }, async (tx) => {
      const rows = await tx.select().from(schema.loyaltySettings).where(eq(schema.loyaltySettings.restaurantId, restaurantId));
      return rows[0] ?? DEFAULTS;
    });
  }

  async set(params: SetLoyaltySettingsParams): Promise<LoyaltySettingsRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const existingRows = await tx.select().from(schema.loyaltySettings).where(eq(schema.loyaltySettings.restaurantId, params.restaurantId));
      const existing = existingRows[0];

      const values = {
        isEnabled: params.isEnabled ?? existing?.isEnabled ?? false,
        earnRateMinorPerPoint: params.earnRateMinorPerPoint ?? existing?.earnRateMinorPerPoint ?? 100n,
        redemptionValueMinorPerPoint: params.redemptionValueMinorPerPoint ?? existing?.redemptionValueMinorPerPoint ?? 100n,
      };

      const rows = existing
        ? await tx
            .update(schema.loyaltySettings)
            .set({ ...values, updatedByUserId: params.actorUserId, updatedAt: new Date() })
            .where(eq(schema.loyaltySettings.id, existing.id))
            .returning()
        : await tx
            .insert(schema.loyaltySettings)
            .values({ restaurantId: params.restaurantId, ...values, updatedByUserId: params.actorUserId })
            .returning();
      const settings = rows[0];
      if (!settings) throw new Error("set: loyalty settings upsert returned no row");

      await this.auditLogService.record(
        { restaurantId: params.restaurantId, actorUserId: params.actorUserId, action: "loyalty_settings.set", targetType: "loyalty_settings", targetId: settings.id },
        tx,
      );
      return settings;
    });
  }
}
