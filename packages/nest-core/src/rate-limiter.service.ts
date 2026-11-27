import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Redis } from "ioredis";
import { REDIS } from "./redis.module.js";

/**
 * P4-01 (section 5: "Requests are rate-limited per restaurant"). A plain
 * fixed-window counter — `key` is the caller's own choice of what to limit
 * together (every call site here keys by `restaurantId` plus a route tag,
 * so one busy public endpoint can't starve another's budget). `INCR` on a
 * key scoped to the current window, with `EXPIRE` set only the first time
 * a window is touched, is enough for this: a burst that straddles two
 * windows can briefly see up to 2x the limit, which this task doesn't ask
 * to prevent — a sliding window would, at the cost of real complexity this
 * doesn't need yet.
 *
 * Fails open on a Redis error, same as MenuSnapshotCacheService (rule 14 —
 * an unreachable rate limiter must never be the reason a legitimate
 * customer's request is rejected). Unlike that cache, a failure here is
 * logged: silently going unlimited is a real, if temporary, weakening of a
 * security control, worth knowing about even though the call site still
 * has to let the request through.
 */
@Injectable()
export class RateLimiterService {
  private readonly logger = new Logger(RateLimiterService.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** Returns true if `key` is still within `limit` requests for the current `windowSeconds`-wide window, incrementing its counter either way. */
  async checkAndConsume(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    try {
      const windowStart = Math.floor(Date.now() / 1000 / windowSeconds);
      const redisKey = `ratelimit:${key}:${windowStart}`;
      const count = await this.redis.incr(redisKey);
      if (count === 1) await this.redis.expire(redisKey, windowSeconds);
      return count <= limit;
    } catch (error) {
      this.logger.warn(`rate limiter unavailable, failing open for key "${key}": ${error instanceof Error ? error.message : String(error)}`);
      return true;
    }
  }
}
