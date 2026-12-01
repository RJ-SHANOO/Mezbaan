import { Body, Controller, Get, Post, Query, UnauthorizedException } from "@nestjs/common";
import {
  ExpiringBatchesQuerySchema,
  FefoSuggestionQuerySchema,
  ListBatchesQuerySchema,
  ReceiveBatchSchema,
  type ExpiringBatch,
  type FefoSuggestion,
  type InventoryBatch,
} from "@mezbaan/contracts";
import { getTenantContext } from "./tenant-context.js";
import { RequirePermission } from "./permission.decorator.js";
import { InventoryBatchesService, type ExpiringBatchRecord, type FefoSuggestionRecord, type InventoryBatchRecord } from "./inventory-batches.service.js";
import { parseOrBadRequest } from "./validation.js";

function toBatchResponse(batch: InventoryBatchRecord): InventoryBatch {
  return {
    id: batch.id,
    branchId: batch.branchId,
    storageLocationId: batch.storageLocationId,
    itemId: batch.itemId,
    batchNumber: batch.batchNumber,
    expiryDate: batch.expiryDate,
    receivedQuantity: batch.receivedQuantity,
    remainingQuantity: batch.remainingQuantity,
    unitCostMinor: batch.unitCostMinor?.toString() ?? null,
    currency: batch.currency,
    goodsReceivedNoteId: batch.goodsReceivedNoteId,
    receivedByUserId: batch.receivedByUserId,
    createdAt: batch.createdAt.toISOString(),
    updatedAt: batch.updatedAt.toISOString(),
  };
}

function toExpiringBatchResponse(batch: ExpiringBatchRecord): ExpiringBatch {
  return { ...toBatchResponse(batch), daysUntilExpiry: batch.daysUntilExpiry };
}

function toSuggestionResponse(suggestion: FefoSuggestionRecord): FefoSuggestion {
  return suggestion;
}

/** P4-11: batch/expiry tracking, FEFO suggestions and expiry alerts — own
 * `inventory.manage` tier, same as par levels/stock items (a back-office
 * stock-setup concern, no POS exposure). */
@Controller("inventory-batches")
export class InventoryBatchesController {
  constructor(private readonly inventoryBatchesService: InventoryBatchesService) {}

  @Get()
  @RequirePermission("inventory.manage")
  async list(@Query() query: unknown): Promise<InventoryBatch[]> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(ListBatchesQuerySchema, query);
    const batches = await this.inventoryBatchesService.list({ restaurantId: tenant.restaurantId, ...request });
    return batches.map(toBatchResponse);
  }

  @Post()
  @RequirePermission("inventory.manage")
  async receive(@Body() body: unknown): Promise<InventoryBatch> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(ReceiveBatchSchema, body);
    const { batch } = await this.inventoryBatchesService.receiveBatch({
      ...request,
      restaurantId: tenant.restaurantId,
      actorUserId: tenant.userId,
      movementType: "adjustment",
      unitCostMinor: request.unitCostMinor !== undefined ? BigInt(request.unitCostMinor) : undefined,
    });
    return toBatchResponse(batch);
  }

  @Get("fefo-suggestion")
  @RequirePermission("inventory.manage")
  async fefoSuggestion(@Query() query: unknown): Promise<FefoSuggestion> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(FefoSuggestionQuerySchema, query);
    const suggestion = await this.inventoryBatchesService.suggestFefoConsumption({ restaurantId: tenant.restaurantId, ...request });
    return toSuggestionResponse(suggestion);
  }
}

@Controller("expiring-batches")
export class ExpiringBatchesController {
  constructor(private readonly inventoryBatchesService: InventoryBatchesService) {}

  @Get()
  @RequirePermission("inventory.manage")
  async list(@Query() query: unknown): Promise<ExpiringBatch[]> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(ExpiringBatchesQuerySchema, query);
    const batches = await this.inventoryBatchesService.getExpiringBatches({ restaurantId: tenant.restaurantId, ...request });
    return batches.map(toExpiringBatchResponse);
  }
}

function requireTenant(): { restaurantId: string; userId: string } {
  const tenant = getTenantContext();
  if (!tenant.authenticated || !tenant.restaurantId || !tenant.userId) {
    throw new UnauthorizedException("Authentication required");
  }
  return { restaurantId: tenant.restaurantId, userId: tenant.userId };
}
