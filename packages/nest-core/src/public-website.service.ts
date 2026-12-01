import { HttpException, HttpStatus, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import type { PublicRestaurantSite } from "@mezbaan/contracts";
import { DATABASE } from "./db.module.js";
import { RateLimiterService } from "./rate-limiter.service.js";

const SITE_NOT_FOUND = "This restaurant doesn't have a public page";
const RATE_LIMITED = "Too many requests — please wait a moment and try again";
const SITE_RATE_LIMIT = 120;
const SITE_RATE_WINDOW_SECONDS = 60;

/**
 * P4-03: the public, unauthenticated half of a restaurant's website —
 * `apps/api-public`'s second real feature, same anonymous-reach reasoning
 * as P4-01's QrOrderingService. `getBySlug` doubles as the "is this even
 * published" check: an unpublished or nonexistent slug gets the exact
 * same 404, never revealing which — nothing here is sensitive, but there's
 * no reason to tell a prober the difference either.
 */
@Injectable()
export class PublicWebsiteService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly rateLimiterService: RateLimiterService,
  ) {}

  async getBySlug(slug: string): Promise<PublicRestaurantSite> {
    const restaurantRows = await withTenant(this.db, { restaurantId: null, isSuperAdmin: true }, (tx) =>
      tx.select({ id: schema.restaurants.id, name: schema.restaurants.name, slug: schema.restaurants.slug, status: schema.restaurants.status }).from(schema.restaurants).where(eq(schema.restaurants.slug, slug)),
    );
    const restaurant = restaurantRows[0];
    if (!restaurant || restaurant.status !== "active") throw new NotFoundException(SITE_NOT_FOUND);

    const withinLimit = await this.rateLimiterService.checkAndConsume(`website:${restaurant.id}`, SITE_RATE_LIMIT, SITE_RATE_WINDOW_SECONDS);
    if (!withinLimit) throw new HttpException(RATE_LIMITED, HttpStatus.TOO_MANY_REQUESTS);

    return withTenant(this.db, { restaurantId: restaurant.id }, async (tx) => {
      const settingsRows = await tx.select().from(schema.restaurantWebsiteSettings).where(eq(schema.restaurantWebsiteSettings.restaurantId, restaurant.id));
      const settings = settingsRows[0];
      if (!settings?.isPublished) throw new NotFoundException(SITE_NOT_FOUND);

      const branches = await tx.select({ id: schema.branches.id, name: schema.branches.name }).from(schema.branches).where(eq(schema.branches.status, "active"));

      return {
        name: restaurant.name,
        slug: restaurant.slug,
        tagline: settings.tagline,
        description: settings.description,
        logoUrl: settings.logoUrl,
        coverImageUrl: settings.coverImageUrl,
        phone: settings.phone,
        email: settings.email,
        openingHours: settings.openingHours,
        branches,
      };
    });
  }
}
