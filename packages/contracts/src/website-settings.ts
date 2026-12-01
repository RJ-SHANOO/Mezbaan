import { z } from "zod";

export const SetWebsiteSettingsSchema = z.object({
  tagline: z.string().min(1).max(200).nullable().optional(),
  description: z.string().min(1).max(5000).nullable().optional(),
  logoUrl: z.string().url().nullable().optional(),
  coverImageUrl: z.string().url().nullable().optional(),
  phone: z.string().min(1).max(40).nullable().optional(),
  email: z.string().email().nullable().optional(),
  openingHours: z.string().min(1).max(2000).nullable().optional(),
  isPublished: z.boolean().optional(),
});
export type SetWebsiteSettings = z.infer<typeof SetWebsiteSettingsSchema>;

export const WebsiteSettingsSchema = z.object({
  tagline: z.string().nullable(),
  description: z.string().nullable(),
  logoUrl: z.string().nullable(),
  coverImageUrl: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  openingHours: z.string().nullable(),
  isPublished: z.boolean(),
  updatedAt: z.string(),
});
export type WebsiteSettings = z.infer<typeof WebsiteSettingsSchema>;

/** P4-03: what the public `/r/:slug` page actually renders — a published
 * subset of WebsiteSettings plus the restaurant's own name/slug and its
 * active branch names. No isPublished/updatedAt here: a caller only ever
 * gets this shape once the publish check has already passed. */
export const PublicRestaurantSiteBranchSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
});
export type PublicRestaurantSiteBranch = z.infer<typeof PublicRestaurantSiteBranchSchema>;

export const PublicRestaurantSiteSchema = z.object({
  name: z.string(),
  slug: z.string(),
  tagline: z.string().nullable(),
  description: z.string().nullable(),
  logoUrl: z.string().nullable(),
  coverImageUrl: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  openingHours: z.string().nullable(),
  branches: z.array(PublicRestaurantSiteBranchSchema),
});
export type PublicRestaurantSite = z.infer<typeof PublicRestaurantSiteSchema>;
