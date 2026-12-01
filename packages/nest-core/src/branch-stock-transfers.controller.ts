import { Body, Controller, Get, Param, Post, Query, UnauthorizedException } from "@nestjs/common";
import { z } from "zod";
import {
  DispatchBranchStockTransferSchema,
  ListBranchStockTransfersQuerySchema,
  ReceiveBranchStockTransferSchema,
  RequestBranchStockTransferSchema,
  SetTransferDiscrepancyReasonCodeSchema,
  type BranchStockTransfer,
  type BranchStockTransferSummary,
  type BranchStockTransferSummaryPage,
  type TransferDiscrepancyReasonCode,
} from "@mezbaan/contracts";
import { getTenantContext } from "./tenant-context.js";
import { RequirePermission } from "./permission.decorator.js";
import {
  BranchStockTransfersService,
  type BranchStockTransferItemRecord,
  type BranchStockTransferRecord,
  type TransferDiscrepancyReasonCodeRecord,
} from "./branch-stock-transfers.service.js";
import { parseOrBadRequest } from "./validation.js";

const TransferIdParamSchema = z.object({ id: z.string().uuid() });

function toReasonCodeResponse(reasonCode: TransferDiscrepancyReasonCodeRecord): TransferDiscrepancyReasonCode {
  return {
    id: reasonCode.id,
    code: reasonCode.code,
    label: reasonCode.label,
    isActive: reasonCode.isActive,
    createdAt: reasonCode.createdAt.toISOString(),
    updatedAt: reasonCode.updatedAt.toISOString(),
  };
}

function toItemResponse(item: BranchStockTransferItemRecord) {
  return {
    id: item.id,
    itemId: item.itemId,
    requestedQuantity: item.requestedQuantity,
    dispatchedQuantity: item.dispatchedQuantity,
    receivedQuantity: item.receivedQuantity,
    discrepancyReasonCode: item.discrepancyReasonCode,
  };
}

function toTransferSummaryResponse(transfer: Omit<BranchStockTransferRecord, "items">): BranchStockTransferSummary {
  return {
    id: transfer.id,
    fromBranchId: transfer.fromBranchId,
    toBranchId: transfer.toBranchId,
    fromStorageLocationId: transfer.fromStorageLocationId,
    toStorageLocationId: transfer.toStorageLocationId,
    status: transfer.status,
    requestedByUserId: transfer.requestedByUserId,
    dispatchedByUserId: transfer.dispatchedByUserId,
    dispatchedAt: transfer.dispatchedAt?.toISOString() ?? null,
    receivedByUserId: transfer.receivedByUserId,
    receivedAt: transfer.receivedAt?.toISOString() ?? null,
    cancelledByUserId: transfer.cancelledByUserId,
    cancelledAt: transfer.cancelledAt?.toISOString() ?? null,
    note: transfer.note,
    createdAt: transfer.createdAt.toISOString(),
    updatedAt: transfer.updatedAt.toISOString(),
  };
}

function toTransferResponse(transfer: BranchStockTransferRecord): BranchStockTransfer {
  return { ...toTransferSummaryResponse(transfer), items: transfer.items.map(toItemResponse) };
}

@Controller("transfer-discrepancy-reason-codes")
export class TransferDiscrepancyReasonCodesController {
  constructor(private readonly branchStockTransfersService: BranchStockTransfersService) {}

  @Get()
  @RequirePermission("inventory.transfer")
  async list(): Promise<TransferDiscrepancyReasonCode[]> {
    const tenant = requireTenant();
    const reasonCodes = await this.branchStockTransfersService.listReasonCodes(tenant.restaurantId);
    return reasonCodes.map(toReasonCodeResponse);
  }

  @Post()
  @RequirePermission("inventory.transfer")
  async set(@Body() body: unknown): Promise<TransferDiscrepancyReasonCode> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(SetTransferDiscrepancyReasonCodeSchema, body);
    const reasonCode = await this.branchStockTransfersService.setReasonCode({ ...request, restaurantId: tenant.restaurantId, actorUserId: tenant.userId });
    return toReasonCodeResponse(reasonCode);
  }
}

@Controller("branch-stock-transfers")
export class BranchStockTransfersController {
  constructor(private readonly branchStockTransfersService: BranchStockTransfersService) {}

  @Get()
  @RequirePermission("inventory.transfer")
  async list(@Query() query: unknown): Promise<BranchStockTransferSummaryPage> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(ListBranchStockTransfersQuerySchema, query);
    const page = await this.branchStockTransfersService.list({ restaurantId: tenant.restaurantId, ...request });
    return { items: page.items.map(toTransferSummaryResponse), nextCursor: page.nextCursor };
  }

  @Post()
  @RequirePermission("inventory.transfer")
  async request(@Body() body: unknown): Promise<BranchStockTransfer> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(RequestBranchStockTransferSchema, body);
    const transfer = await this.branchStockTransfersService.request({ ...request, restaurantId: tenant.restaurantId, actorUserId: tenant.userId });
    return toTransferResponse(transfer);
  }

  @Get(":id")
  @RequirePermission("inventory.transfer")
  async get(@Param() params: unknown): Promise<BranchStockTransfer> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(TransferIdParamSchema, params);
    const transfer = await this.branchStockTransfersService.get({ restaurantId: tenant.restaurantId, transferId: id });
    return toTransferResponse(transfer);
  }

  @Post(":id/dispatch")
  @RequirePermission("inventory.transfer")
  async dispatch(@Param() params: unknown, @Body() body: unknown): Promise<BranchStockTransfer> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(TransferIdParamSchema, params);
    const request = parseOrBadRequest(DispatchBranchStockTransferSchema, body);
    const transfer = await this.branchStockTransfersService.dispatch({ ...request, restaurantId: tenant.restaurantId, actorUserId: tenant.userId, transferId: id });
    return toTransferResponse(transfer);
  }

  @Post(":id/receive")
  @RequirePermission("inventory.transfer")
  async receive(@Param() params: unknown, @Body() body: unknown): Promise<BranchStockTransfer> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(TransferIdParamSchema, params);
    const request = parseOrBadRequest(ReceiveBranchStockTransferSchema, body);
    const transfer = await this.branchStockTransfersService.receive({ ...request, restaurantId: tenant.restaurantId, actorUserId: tenant.userId, transferId: id });
    return toTransferResponse(transfer);
  }

  @Post(":id/cancel")
  @RequirePermission("inventory.transfer")
  async cancel(@Param() params: unknown): Promise<BranchStockTransfer> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(TransferIdParamSchema, params);
    const transfer = await this.branchStockTransfersService.cancel({ restaurantId: tenant.restaurantId, actorUserId: tenant.userId, transferId: id });
    return toTransferResponse(transfer);
  }
}

function requireTenant(): { restaurantId: string; userId: string } {
  const tenant = getTenantContext();
  if (!tenant.authenticated || !tenant.restaurantId || !tenant.userId) {
    throw new UnauthorizedException("Authentication required");
  }
  return { restaurantId: tenant.restaurantId, userId: tenant.userId };
}
