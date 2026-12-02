import { Controller, Get, Query, UnauthorizedException } from "@nestjs/common";
import { ListReorderSuggestionsQuerySchema, type ReorderSuggestion } from "@mezbaan/contracts";
import { getTenantContext } from "./tenant-context.js";
import { RequirePermission } from "./permission.decorator.js";
import { ReorderSuggestionsService, type ReorderSuggestionRecord } from "./reorder-suggestions.service.js";
import { parseOrBadRequest } from "./validation.js";

function toSuggestionResponse(suggestion: ReorderSuggestionRecord): ReorderSuggestion {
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

function requireTenant(): { restaurantId: string; userId: string } {
  const tenant = getTenantContext();
  if (!tenant.authenticated || !tenant.restaurantId || !tenant.userId) {
    throw new UnauthorizedException("Authentication required");
  }
  return { restaurantId: tenant.restaurantId, userId: tenant.userId };
}
