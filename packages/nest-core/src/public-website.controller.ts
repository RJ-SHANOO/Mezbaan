import { Controller, Get, Param } from "@nestjs/common";
import { z } from "zod";
import type { PublicRestaurantSite } from "@mezbaan/contracts";
import { PublicWebsiteService } from "./public-website.service.js";
import { parseOrBadRequest } from "./validation.js";

const SlugParamSchema = z.object({ slug: z.string().min(1) });

/** P4-03: no `@RequirePermission` here, deliberately — same reasoning as QrOrderingController. */
@Controller("website")
export class PublicWebsiteController {
  constructor(private readonly publicWebsiteService: PublicWebsiteService) {}

  @Get(":slug")
  async get(@Param() params: unknown): Promise<PublicRestaurantSite> {
    const { slug } = parseOrBadRequest(SlugParamSchema, params);
    return this.publicWebsiteService.getBySlug(slug);
  }
}
