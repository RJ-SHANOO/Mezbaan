import { z } from "zod";
import { CurrencyCodeSchema } from "./currency.js";
import { pageResponseSchema } from "./pagination.js";

const MINOR_UNITS_PATTERN = /^-?\d+$/;
const MinorUnitsSchema = z.string().regex(MINOR_UNITS_PATTERN, "must be an integer string");

export const CentralPurchaseOrderStatusSchema = z.enum(["draft", "approved", "sent", "partly_received", "closed"]);
export type CentralPurchaseOrderStatus = z.infer<typeof CentralPurchaseOrderStatusSchema>;

export const CentralPurchaseOrderAllocationInputSchema = z.object({
  branchId: z.string().uuid(),
  quantity: z.number().positive(),
});
export type CentralPurchaseOrderAllocationInput = z.infer<typeof CentralPurchaseOrderAllocationInputSchema>;

export const CentralPurchaseOrderItemInputSchema = z.object({
  itemId: z.string().uuid(),
  unitId: z.string().uuid(),
  unitCostMinor: MinorUnitsSchema,
  allocations: z.array(CentralPurchaseOrderAllocationInputSchema).min(1),
});
export type CentralPurchaseOrderItemInput = z.infer<typeof CentralPurchaseOrderItemInputSchema>;

export const CreateCentralPurchaseOrderSchema = z.object({
  supplierId: z.string().uuid(),
  currency: CurrencyCodeSchema,
  note: z.string().min(1).optional(),
  items: z.array(CentralPurchaseOrderItemInputSchema).min(1),
});
export type CreateCentralPurchaseOrder = z.infer<typeof CreateCentralPurchaseOrderSchema>;

export const ApproveCentralPurchaseOrderSchema = z.object({
  managerUserId: z.string().uuid(),
  managerPin: z.string().min(1),
});
export type ApproveCentralPurchaseOrder = z.infer<typeof ApproveCentralPurchaseOrderSchema>;

export const CentralPurchaseOrderAllocationSchema = z.object({
  id: z.string().uuid(),
  branchId: z.string().uuid(),
  quantity: z.number(),
  receivedQuantity: z.number(),
});
export type CentralPurchaseOrderAllocation = z.infer<typeof CentralPurchaseOrderAllocationSchema>;

export const CentralPurchaseOrderItemSchema = z.object({
  id: z.string().uuid(),
  itemId: z.string().uuid(),
  unitId: z.string().uuid(),
  unitCostMinor: MinorUnitsSchema,
  currency: z.string(),
  allocations: z.array(CentralPurchaseOrderAllocationSchema),
});
export type CentralPurchaseOrderItem = z.infer<typeof CentralPurchaseOrderItemSchema>;

export const CentralPurchaseOrderSchema = z.object({
  id: z.string().uuid(),
  supplierId: z.string().uuid(),
  status: CentralPurchaseOrderStatusSchema,
  currency: z.string(),
  note: z.string().nullable(),
  createdByUserId: z.string().uuid(),
  approvedByUserId: z.string().uuid().nullable(),
  approvedAt: z.string().nullable(),
  sentAt: z.string().nullable(),
  closedAt: z.string().nullable(),
  items: z.array(CentralPurchaseOrderItemSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type CentralPurchaseOrder = z.infer<typeof CentralPurchaseOrderSchema>;

export const CentralPurchaseOrderSummarySchema = CentralPurchaseOrderSchema.omit({ items: true });
export type CentralPurchaseOrderSummary = z.infer<typeof CentralPurchaseOrderSummarySchema>;

export const ListCentralPurchaseOrdersQuerySchema = z.object({
  supplierId: z.string().uuid().optional(),
  status: CentralPurchaseOrderStatusSchema.optional(),
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type ListCentralPurchaseOrdersQuery = z.infer<typeof ListCentralPurchaseOrdersQuerySchema>;

export const CentralPurchaseOrderSummaryPageSchema = pageResponseSchema(CentralPurchaseOrderSummarySchema);
export type CentralPurchaseOrderSummaryPage = z.infer<typeof CentralPurchaseOrderSummaryPageSchema>;
