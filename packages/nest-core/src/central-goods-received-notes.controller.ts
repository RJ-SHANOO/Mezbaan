import { Body, Controller, Get, Param, Post, UnauthorizedException } from "@nestjs/common";
import { z } from "zod";
import { RecordCentralGoodsReceivedNoteSchema, type CentralGoodsReceivedNote } from "@mezbaan/contracts";
import { getTenantContext } from "./tenant-context.js";
import { RequirePermission } from "./permission.decorator.js";
import { CentralGoodsReceivedNotesService, type CentralGoodsReceivedNoteRecord } from "./central-goods-received-notes.service.js";
import { parseOrBadRequest } from "./validation.js";

const CentralGoodsReceivedNoteIdParamSchema = z.object({ id: z.string().uuid() });
const CentralPurchaseOrderIdParamSchema = z.object({ centralPurchaseOrderId: z.string().uuid() });

function toNoteResponse(note: CentralGoodsReceivedNoteRecord): CentralGoodsReceivedNote {
  return {
    id: note.id,
    centralPurchaseOrderId: note.centralPurchaseOrderId,
    branchId: note.branchId,
    storageLocationId: note.storageLocationId,
    receivedByUserId: note.receivedByUserId,
    note: note.note,
    items: note.items.map((item) => ({
      id: item.id,
      centralPurchaseOrderAllocationId: item.centralPurchaseOrderAllocationId,
      itemId: item.itemId,
      deliveredQuantity: item.deliveredQuantity,
      rejectedQuantity: item.rejectedQuantity,
      acceptedQuantity: item.acceptedQuantity,
      rejectionReasonCode: item.rejectionReasonCode,
      invoicedUnitCostMinor: item.invoicedUnitCostMinor.toString(),
      orderedUnitCostMinor: item.orderedUnitCostMinor.toString(),
      priceDifferenceMinor: item.priceDifferenceMinor.toString(),
      currency: item.currency,
      createdAt: item.createdAt.toISOString(),
    })),
    createdAt: note.createdAt.toISOString(),
  };
}

@Controller("central-goods-received-notes")
export class CentralGoodsReceivedNotesController {
  constructor(private readonly centralGoodsReceivedNotesService: CentralGoodsReceivedNotesService) {}

  @Get(":id")
  @RequirePermission("purchasing.manage")
  async get(@Param() params: unknown): Promise<CentralGoodsReceivedNote> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(CentralGoodsReceivedNoteIdParamSchema, params);
    const note = await this.centralGoodsReceivedNotesService.get({ restaurantId: tenant.restaurantId, centralGoodsReceivedNoteId: id });
    return toNoteResponse(note);
  }

  @Post()
  @RequirePermission("purchasing.receive")
  async record(@Body() body: unknown): Promise<CentralGoodsReceivedNote> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(RecordCentralGoodsReceivedNoteSchema, body);
    const note = await this.centralGoodsReceivedNotesService.record({
      ...request,
      restaurantId: tenant.restaurantId,
      actorUserId: tenant.userId,
      items: request.items.map((item) => ({ ...item, invoicedUnitCostMinor: BigInt(item.invoicedUnitCostMinor) })),
    });
    return toNoteResponse(note);
  }
}

@Controller("central-purchase-orders/:centralPurchaseOrderId/goods-received-notes")
export class CentralPurchaseOrderGoodsReceivedNotesController {
  constructor(private readonly centralGoodsReceivedNotesService: CentralGoodsReceivedNotesService) {}

  @Get()
  @RequirePermission("purchasing.manage")
  async list(@Param() params: unknown): Promise<CentralGoodsReceivedNote[]> {
    const tenant = requireTenant();
    const { centralPurchaseOrderId } = parseOrBadRequest(CentralPurchaseOrderIdParamSchema, params);
    const notes = await this.centralGoodsReceivedNotesService.listForCentralPurchaseOrder({ restaurantId: tenant.restaurantId, centralPurchaseOrderId });
    return notes.map(toNoteResponse);
  }
}

function requireTenant(): { restaurantId: string; userId: string } {
  const tenant = getTenantContext();
  if (!tenant.authenticated || !tenant.restaurantId || !tenant.userId) {
    throw new UnauthorizedException("Authentication required");
  }
  return { restaurantId: tenant.restaurantId, userId: tenant.userId };
}
