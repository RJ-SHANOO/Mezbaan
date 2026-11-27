import { z } from "zod";
import { CurrencyCodeSchema } from "./currency.js";

/** P4-01: what a customer sees after scanning a table's QR code — enough to
 * confirm "you're ordering at Table 5, Main Branch," before the menu loads. */
export const QrTableSchema = z.object({
  restaurantName: z.string(),
  branchName: z.string(),
  tableId: z.string().uuid(),
  tableName: z.string(),
});
export type QrTable = z.infer<typeof QrTableSchema>;

const MINOR_UNITS_PATTERN = /^-?\d+$/;
const MinorAmountSchema = z.string().regex(MINOR_UNITS_PATTERN, "must be an integer string");

export const PublicModifierOptionSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  unitPriceMinor: MinorAmountSchema,
  currency: CurrencyCodeSchema,
});
export type PublicModifierOption = z.infer<typeof PublicModifierOptionSchema>;

export const PublicModifierGroupSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  minSelections: z.number().int(),
  maxSelections: z.number().int().nullable(),
  options: z.array(PublicModifierOptionSchema),
});
export type PublicModifierGroup = z.infer<typeof PublicModifierGroupSchema>;

export const PublicMenuVariantSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  unitPriceMinor: MinorAmountSchema,
  currency: CurrencyCodeSchema,
});
export type PublicMenuVariant = z.infer<typeof PublicMenuVariantSchema>;

export const PublicMenuProductSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  imageUrl: z.string().nullable(),
  // Null when the product is only sold through its own variants (no bare price of its own) — see QrOrderingService's own docs.
  unitPriceMinor: MinorAmountSchema.nullable(),
  currency: CurrencyCodeSchema.nullable(),
  variants: z.array(PublicMenuVariantSchema),
  modifierGroups: z.array(PublicModifierGroupSchema),
});
export type PublicMenuProduct = z.infer<typeof PublicMenuProductSchema>;

export const PublicMenuCategorySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  products: z.array(PublicMenuProductSchema),
});
export type PublicMenuCategory = z.infer<typeof PublicMenuCategorySchema>;

export const PublicMenuSchema = z.object({
  restaurantName: z.string(),
  branchName: z.string(),
  tableName: z.string(),
  categories: z.array(PublicMenuCategorySchema),
});
export type PublicMenu = z.infer<typeof PublicMenuSchema>;

export const PlaceQrOrderItemSchema = z
  .object({
    productId: z.string().uuid().optional(),
    variantId: z.string().uuid().optional(),
    quantity: z.number().int().positive().optional(),
    notes: z.string().min(1).optional(),
    modifierOptionIds: z.array(z.string().uuid()).optional(),
  })
  .refine((data) => (data.productId !== undefined) !== (data.variantId !== undefined), {
    message: "exactly one of productId or variantId must be set",
    path: ["productId"],
  });
export type PlaceQrOrderItem = z.infer<typeof PlaceQrOrderItemSchema>;

export const PlaceQrOrderSchema = z.object({
  qrToken: z.string().min(1),
  items: z.array(PlaceQrOrderItemSchema).min(1),
});
export type PlaceQrOrder = z.infer<typeof PlaceQrOrderSchema>;

export const QrOrderConfirmationItemSchema = z.object({
  id: z.string().uuid(),
  productId: z.string().uuid().nullable(),
  variantId: z.string().uuid().nullable(),
  quantity: z.number().int(),
  unitPriceMinor: MinorAmountSchema,
  currency: CurrencyCodeSchema,
  modifierOptionIds: z.array(z.string().uuid()),
});
export type QrOrderConfirmationItem = z.infer<typeof QrOrderConfirmationItemSchema>;

export const QrOrderConfirmationSchema = z.object({
  orderId: z.string().uuid(),
  tableName: z.string(),
  items: z.array(QrOrderConfirmationItemSchema),
  totalMinor: MinorAmountSchema,
  currency: CurrencyCodeSchema,
});
export type QrOrderConfirmation = z.infer<typeof QrOrderConfirmationSchema>;
