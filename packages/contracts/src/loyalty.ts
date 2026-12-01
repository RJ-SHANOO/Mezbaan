import { z } from "zod";
import { pageResponseSchema } from "./pagination.js";

const MINOR_UNITS_PATTERN = /^-?\d+$/;
const MinorUnitsSchema = z.string().regex(MINOR_UNITS_PATTERN, "must be an integer string");
const PointsSchema = z.string().regex(MINOR_UNITS_PATTERN, "must be an integer string");

export const LoyaltySettingsSchema = z.object({
  isEnabled: z.boolean(),
  earnRateMinorPerPoint: MinorUnitsSchema,
  redemptionValueMinorPerPoint: MinorUnitsSchema,
  updatedAt: z.string(),
});
export type LoyaltySettings = z.infer<typeof LoyaltySettingsSchema>;

export const SetLoyaltySettingsSchema = z.object({
  isEnabled: z.boolean().optional(),
  earnRateMinorPerPoint: MinorUnitsSchema.optional(),
  redemptionValueMinorPerPoint: MinorUnitsSchema.optional(),
});
export type SetLoyaltySettings = z.infer<typeof SetLoyaltySettingsSchema>;

export const LoyaltyBalanceSchema = z.object({
  points: PointsSchema,
});
export type LoyaltyBalance = z.infer<typeof LoyaltyBalanceSchema>;

export const RedeemLoyaltyPointsSchema = z.object({
  points: z.string().regex(/^\d+$/, "must be a positive integer string"),
  note: z.string().min(1).optional(),
});
export type RedeemLoyaltyPoints = z.infer<typeof RedeemLoyaltyPointsSchema>;

export const LoyaltyLedgerEntrySchema = z.object({
  id: z.string().uuid(),
  customerId: z.string().uuid(),
  entryType: z.enum(["earn", "redeem", "adjustment"]),
  points: PointsSchema,
  invoiceId: z.string().uuid().nullable(),
  note: z.string().nullable(),
  actorUserId: z.string().uuid(),
  createdAt: z.string(),
});
export type LoyaltyLedgerEntry = z.infer<typeof LoyaltyLedgerEntrySchema>;

export const ListLoyaltyLedgerQuerySchema = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type ListLoyaltyLedgerQuery = z.infer<typeof ListLoyaltyLedgerQuerySchema>;

export const LoyaltyLedgerEntryPageSchema = pageResponseSchema(LoyaltyLedgerEntrySchema);
export type LoyaltyLedgerEntryPage = z.infer<typeof LoyaltyLedgerEntryPageSchema>;
