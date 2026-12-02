import { Controller, Get, Query, UnauthorizedException } from "@nestjs/common";
import {
  ListForecastedReorderSuggestionsQuerySchema,
  ListReorderSuggestionsQuerySchema,
  type ForecastedReorderSuggestion,
  type ReorderSuggestion,
} from "@mezbaan/contracts";
import { getTenantContext } from "./tenant-context.js";
import { RequirePermission } from "./permission.decorator.js";
import { ReorderSuggestionsService, type ForecastedReorderSuggestionRecord, type ReorderSuggestionRecord } from "./reorder-suggestions.service.js";
import { parseOrBadRequest } from "./validation.js";

function toSuggestionResponse(suggestion: ReorderSuggestionRecord): ReorderSuggestion {
  return suggestion;
}

function toForecastedSuggestionResponse(suggestion: ForecastedReorderSuggestionRecord): ForecastedReorderSuggestion {
  return suggestion;
}

@Controller("reorder-suggestions")
export class ReorderSuggestionsController {
  constructor(private readonly reorderSuggestionsService: ReorderSuggestionsService) {}

  @Get()
  @RequirePermission("inventory.manage")
  async list(@Query() query: unknown): Promise<ReorderSuggestion[]> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(ListReorderSuggestionsQuerySchema, query);
    const suggestions = await this.reorderSuggestionsService.getSuggestions({ restaurantId: tenant.restaurantId, ...request });
    return suggestions.map(toSuggestionResponse);
  }
}

/** P4-15: a separate route from /reorder-suggestions, not a query-param
 * toggle on it — the two answer genuinely different questions ("what's
 * low right now" vs. "what's forecasted to go low"), with different
 * trigger conditions and response shapes. */
@Controller("forecasted-reorder-suggestions")
export class ForecastedReorderSuggestionsController {
  constructor(private readonly reorderSuggestionsService: ReorderSuggestionsService) {}

  @Get()
  @RequirePermission("inventory.manage")
  async list(@Query() query: unknown): Promise<ForecastedReorderSuggestion[]> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(ListForecastedReorderSuggestionsQuerySchema, query);
    const suggestions = await this.reorderSuggestionsService.getForecastedShortfalls({ restaurantId: tenant.restaurantId, ...request });
    return suggestions.map(toForecastedSuggestionResponse);
  }
}

function requireTenant(): { restaurantId: string; userId: string } {
  const tenant = getTenantContext();
  if (!tenant.authenticated || !tenant.restaurantId || !tenant.userId) {
    throw new UnauthorizedException("Authentication required");
  }
  return { restaurantId: tenant.restaurantId, userId: tenant.userId };
}
