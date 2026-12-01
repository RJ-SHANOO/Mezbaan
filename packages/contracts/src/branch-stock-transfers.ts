import { z } from "zod";
import { pageResponseSchema } from "./pagination.js";

export const BranchStockTransferStatusSchema = z.enum(["requested", "dispatched", "received", "cancelled"]);
export type BranchStockTransferStatus = z.infer<typeof BranchStockTransferStatusSchema>;

export const SetTransferDiscrepancyReasonCodeSchema = z.object({
  code: z.string().min(1),
  label: z.string().min(1),
  isActive: z.boolean().optional(),
});
export type SetTransferDiscrepancyReasonCode = z.infer<typeof SetTransferDiscrepancyReasonCodeSchema>;

export const TransferDiscrepancyReasonCodeSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  label: z.string(),
  isActive: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TransferDiscrepancyReasonCode = z.infer<typeof TransferDiscrepancyReasonCodeSchema>;

export const TransferItemInputSchema = z.object({
  itemId: z.string().uuid(),
  quantity: z.number().positive(),
});
export type TransferItemInput = z.infer<typeof TransferItemInputSchema>;

export const RequestBranchStockTransferSchema = z.object({
  fromBranchId: z.string().uuid(),
  toBranchId: z.string().uuid(),
  fromStorageLocationId: z.string().uuid(),
  toStorageLocationId: z.string().uuid(),
  note: z.string().min(1).optional(),
  items: z.array(TransferItemInputSchema).min(1),
});
export type RequestBranchStockTransfer = z.infer<typeof RequestBranchStockTransferSchema>;

export const DispatchItemInputSchema = z.object({
  transferItemId: z.string().uuid(),
  dispatchedQuantity: z.number().min(0),
});
export type DispatchItemInput = z.infer<typeof DispatchItemInputSchema>;

export const DispatchBranchStockTransferSchema = z.object({
  items: z.array(DispatchItemInputSchema).min(1),
});
export type DispatchBranchStockTransfer = z.infer<typeof DispatchBranchStockTransferSchema>;

export const ReceiveItemInputSchema = z.object({
  transferItemId: z.string().uuid(),
  receivedQuantity: z.number().min(0),
  discrepancyReasonCode: z.string().min(1).optional(),
});
export type ReceiveItemInput = z.infer<typeof ReceiveItemInputSchema>;

export const ReceiveBranchStockTransferSchema = z.object({
  items: z.array(ReceiveItemInputSchema).min(1),
});
export type ReceiveBranchStockTransfer = z.infer<typeof ReceiveBranchStockTransferSchema>;

export const BranchStockTransferItemSchema = z.object({
  id: z.string().uuid(),
  itemId: z.string().uuid(),
  requestedQuantity: z.number(),
  dispatchedQuantity: z.number().nullable(),
  receivedQuantity: z.number().nullable(),
  discrepancyReasonCode: z.string().nullable(),
});
export type BranchStockTransferItem = z.infer<typeof BranchStockTransferItemSchema>;

export const BranchStockTransferSchema = z.object({
  id: z.string().uuid(),
  fromBranchId: z.string().uuid(),
  toBranchId: z.string().uuid(),
  fromStorageLocationId: z.string().uuid(),
  toStorageLocationId: z.string().uuid(),
  status: BranchStockTransferStatusSchema,
  requestedByUserId: z.string().uuid(),
  dispatchedByUserId: z.string().uuid().nullable(),
  dispatchedAt: z.string().nullable(),
  receivedByUserId: z.string().uuid().nullable(),
  receivedAt: z.string().nullable(),
  cancelledByUserId: z.string().uuid().nullable(),
  cancelledAt: z.string().nullable(),
  note: z.string().nullable(),
  items: z.array(BranchStockTransferItemSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type BranchStockTransfer = z.infer<typeof BranchStockTransferSchema>;

export const ListBranchStockTransfersQuerySchema = z.object({
  fromBranchId: z.string().uuid().optional(),
  toBranchId: z.string().uuid().optional(),
  status: BranchStockTransferStatusSchema.optional(),
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type ListBranchStockTransfersQuery = z.infer<typeof ListBranchStockTransfersQuerySchema>;

export const BranchStockTransferSummarySchema = BranchStockTransferSchema.omit({ items: true });
export type BranchStockTransferSummary = z.infer<typeof BranchStockTransferSummarySchema>;

export const BranchStockTransferSummaryPageSchema = pageResponseSchema(BranchStockTransferSummarySchema);
export type BranchStockTransferSummaryPage = z.infer<typeof BranchStockTransferSummaryPageSchema>;
