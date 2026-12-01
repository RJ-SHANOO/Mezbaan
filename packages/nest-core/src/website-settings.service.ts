import { Inject, Injectable } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { AuditLogService } from "./audit-log.service.js";
import { DATABASE } from "./db.module.js";

export interface WebsiteSettingsRecord {
  tagline: string | null;
  description: string | null;
  logoUrl: string | null;
  coverImageUrl: string | null;
  phone: string | null;
  email: string | null;
  openingHours: string | null;
  isPublished: boolean;
  updatedAt: Date;
}

export interface SetWebsiteSettingsParams {
  restaurantId: string;
  actorUserId: string;
  tagline?: string | null;
  description?: string | null;
  logoUrl?: string | null;
  coverImageUrl?: string | null;
  phone?: string | null;
  email?: string | null;
  openingHours?: string | null;
  isPublished?: boolean;
}

const DEFAULTS: WebsiteSettingsRecord = {
  tagline: null,
  description: null,
  logoUrl: null,
  coverImageUrl: null,
  phone: null,
  email: null,
  openingHours: null,
  isPublished: false,
  updatedAt: new Date(0),
};

/**
 * P4-03: the admin-editable half of a restaurant's public website — see
 * restaurant-website-settings.ts's own docs for why `isPublished` starts
 * false. Same single-row-per-restaurant upsert shape as ReceiptSettingsService
 * (P2-33): a restaurant that's never configured this gets honest defaults
 * (nothing published) rather than an error.
 */
@Injectable()
export class WebsiteSettingsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly auditLogService: AuditLogService,
  ) {}

  async get(restaurantId: string): Promise<WebsiteSettingsRecord> {
    return withTenant(this.db, { restaurantId }, async (tx) => {
      const rows = await tx.select().from(schema.restaurantWebsiteSettings).where(eq(schema.restaurantWebsiteSettings.restaurantId, restaurantId));
      return rows[0] ?? DEFAULTS;
    });
  }

  async set(params: SetWebsiteSettingsParams): Promise<WebsiteSettingsRecord> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const existingRows = await tx.select().from(schema.restaurantWebsiteSettings).where(eq(schema.restaurantWebsiteSettings.restaurantId, params.restaurantId));
      const existing = existingRows[0];

      const values = {
        tagline: params.tagline !== undefined ? params.tagline : existing?.tagline ?? null,
        description: params.description !== undefined ? params.description : existing?.description ?? null,
        logoUrl: params.logoUrl !== undefined ? params.logoUrl : existing?.logoUrl ?? null,
        coverImageUrl: params.coverImageUrl !== undefined ? params.coverImageUrl : existing?.coverImageUrl ?? null,
        phone: params.phone !== undefined ? params.phone : existing?.phone ?? null,
        email: params.email !== undefined ? params.email : existing?.email ?? null,
        openingHours: params.openingHours !== undefined ? params.openingHours : existing?.openingHours ?? null,
        isPublished: params.isPublished ?? existing?.isPublished ?? false,
      };

      const rows = existing
        ? await tx.update(schema.restaurantWebsiteSettings).set({ ...values, updatedAt: new Date() }).where(eq(schema.restaurantWebsiteSettings.id, existing.id)).returning()
        : await tx.insert(schema.restaurantWebsiteSettings).values({ restaurantId: params.restaurantId, ...values }).returning();
      const settings = rows[0];
      if (!settings) throw new Error("set: website settings upsert returned no row");

      await this.auditLogService.record(
        { restaurantId: params.restaurantId, actorUserId: params.actorUserId, action: "website_settings.set", targetType: "website_settings", targetId: settings.id },
        tx,
      );
      return settings;
    });
  }
}
