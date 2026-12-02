import { z } from "zod";

const MINOR_UNITS_PATTERN = /^-?\d+$/;
const MinorUnitsSchema = z.string().regex(MINOR_UNITS_PATTERN, "must be an integer string");

export const CentralGoodsReceivedNoteItemInputSchema = z
  .object({
    centralPurchaseOrderAllocationId: z.string().uuid(),
    deliveredQuantity: z.number().positive(),
    rejectedQuantity: z.number().min(0).optional(),
    rejectionReasonCode: z.string().min(1).optional(),
    invoicedUnitCostMinor: MinorUnitsSchema,
  })
  .refine((data) => (data.rejectedQuantity ?? 0) <= data.deliveredQuantity, {
    message: "rejectedQuantity cannot exceed deliveredQuantity",
    path: ["rejectedQuantity"],
  })
  .refine((data) => (data.rejectedQuantity ?? 0) === 0 || data.rejectionReasonCode !== undefined, {
    message: "rejectionReasonCode is required whenever rejectedQuantity is greater than zero",
    path: ["rejectionReasonCode"],
  });
export type CentralGoodsReceivedNoteItemInput = z.infer<typeof CentralGoodsReceivedNoteItemInputSchema>;

export const RecordCentralGoodsReceivedNoteSchema = z.object({
  centralPurchaseOrderId: z.string().uuid(),
  branchId: z.string().uuid(),
  storageLocationId: z.string().uuid(),
  note: z.string().min(1).optional(),
  items: z.array(CentralGoodsReceivedNoteItemInputSchema).min(1),
});
export type RecordCentralGoodsReceivedNote = z.infer<typeof RecordCentralGoodsReceivedNoteSchema>;

export const CentralGoodsReceivedNoteItemSchema = z.object({
  id: z.string().uuid(),
  centralPurchaseOrderAllocationId: z.string().uuid(),
  itemId: z.string().uuid(),
  deliveredQuantity: z.number(),
  rejectedQuantity: z.number(),
  acceptedQuantity: z.number(),
  rejectionReasonCode: z.string().nullable(),
  invoicedUnitCostMinor: MinorUnitsSchema,
  orderedUnitCostMinor: MinorUnitsSchema,
  priceDifferenceMinor: MinorUnitsSchema,
  currency: z.string(),
  createdAt: z.string(),
});
export type CentralGoodsReceivedNoteItem = z.infer<typeof CentralGoodsReceivedNoteItemSchema>;

export const CentralGoodsReceivedNoteSchema = z.object({
  id: z.string().uuid(),
  centralPurchaseOrderId: z.string().uuid(),
  branchId: z.string().uuid(),
  storageLocationId: z.string().uuid(),
  receivedByUserId: z.string().uuid(),
  note: z.string().nullable(),
  items: z.array(CentralGoodsReceivedNoteItemSchema),
  createdAt: z.string(),
});
export type CentralGoodsReceivedNote = z.infer<typeof CentralGoodsReceivedNoteSchema>;
