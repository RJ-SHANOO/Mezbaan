import { Module, type DynamicModule } from "@nestjs/common";
import { PublicWebsiteController } from "./public-website.controller.js";
import { PublicWebsiteService } from "./public-website.service.js";
import { RateLimiterService } from "./rate-limiter.service.js";

/** Requires DbModule.forRoot(...) and RedisModule.forRoot(...) to already be imported, same as QrOrderingModule. */
@Module({})
export class PublicWebsiteModule {
  static forRoot(): DynamicModule {
    return {
      module: PublicWebsiteModule,
      controllers: [PublicWebsiteController],
      providers: [PublicWebsiteService, RateLimiterService],
    };
  }
}
