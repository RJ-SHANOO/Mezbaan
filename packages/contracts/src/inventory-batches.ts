import { z } from "zod";
import { BooleanQueryParamSchema } from "./query-params.js";

const MINOR_UNITS_PATTERN = /^-?\d+$/;
const MinorUnitsSchema = z.string().regex(MINOR_UNITS_PATTERN, "must be an integer string");
const DateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD");

// P4-11: a manual batch (no purchase order behind it) records a plain stock
// increase against the batch — "adjustment" is the movement type every other
// uncategorized stock-level correction in this codebase already uses.
export const ReceiveBatchSchema = z.object({
  storageLocationId: z.string().uuid(),
  itemId: z.string().uuid(),
  quantity: z.number().positive(),
  batchNumber: z.string().min(1).optional(),
  expiryDate: DateOnlySchema.optional(),
  unitCostMinor: MinorUnitsSchema.optional(),
  currency: z.string().optional(),
  note: z.string().min(1).optional(),
});
export type ReceiveBatch = z.infer<typeof ReceiveBatchSchema>;

export const InventoryBatchSchema = z.object({
  id: z.string().uuid(),
  branchId: z.string().uuid(),
  storageLocationId: z.string().uuid(),
  itemId: z.string().uuid(),
  batchNumber: z.string().nullable(),
  expiryDate: z.string().nullable(),
  receivedQuantity: z.number(),
  remainingQuantity: z.number(),
  unitCostMinor: MinorUnitsSchema.nullable(),
  currency: z.string().nullable(),
  goodsReceivedNoteId: z.string().uuid().nullable(),
  receivedByUserId: z.string().uuid(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type InventoryBatch = z.infer<typeof InventoryBatchSchema>;

export const ListBatchesQuerySchema = z.object({
  storageLocationId: z.string().uuid().optional(),
  itemId: z.string().uuid().optional(),
  /** Exclude a batch that's already fully consumed (remainingQuantity <= 0) — the default for "what's actually on hand." */
  includeExhausted: BooleanQueryParamSchema.optional(),
});
export type ListBatchesQuery = z.infer<typeof ListBatchesQuerySchema>;

export const FefoSuggestionQuerySchema = z.object({
  storageLocationId: z.string().uuid(),
  itemId: z.string().uuid(),
  quantityNeeded: z.coerce.number().positive(),
});
export type FefoSuggestionQuery = z.infer<typeof FefoSuggestionQuerySchema>;

export const FefoAllocationSchema = z.object({
  batchId: z.string().uuid(),
  batchNumber: z.string().nullable(),
  expiryDate: z.string().nullable(),
  quantity: z.number(),
});
export type FefoAllocation = z.infer<typeof FefoAllocationSchema>;

export const FefoSuggestionSchema = z.object({
  quantityNeeded: z.number(),
  allocations: z.array(FefoAllocationSchema),
  /** quantityNeeded minus what the suggested allocations actually cover — zero
   * when there's enough tracked stock; positive when there isn't (rule 12:
   * this is informational, never a reason to block the caller's own movement). */
  shortfall: z.number(),
});
export type FefoSuggestion = z.infer<typeof FefoSuggestionSchema>;

export const ExpiringBatchesQuerySchema = z.object({
  branchId: z.string().uuid().optional(),
  /** Batches expiring on or before today + this many days. Defaults to 7. */
  withinDays: z.coerce.number().int().min(0).optional(),
});
export type ExpiringBatchesQuery = z.infer<typeof ExpiringBatchesQuerySchema>;

export const ExpiringBatchSchema = InventoryBatchSchema.extend({
  daysUntilExpiry: z.number().int(),
});
export type ExpiringBatch = z.infer<typeof ExpiringBatchSchema>;
