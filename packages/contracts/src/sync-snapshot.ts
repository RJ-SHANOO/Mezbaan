import { z } from "zod";
import { exactlyOneOfThree, OrderTypeSchema } from "./price-lists.js";

// Phase 1 scope was staff (with PIN hashes, so P1-27b can verify offline) and
// branches (the closest thing to "settings" that exists today). P2-11 adds the
// `menu` section this comment used to say was still missing — see
// SnapshotMenuSchema below.
export const SnapshotStaffMemberSchema = z.object({
  id: z.string().uuid(),
  displayName: z.string(),
  email: z.string(),
  roleKey: z.string(),
  branchId: z.string().uuid().nullable(),
  status: z.enum(["active", "disabled"]),
  // Null for a user who's never set a manager PIN (P1-13) — nothing to verify
  // offline for them yet.
  pinHash: z.string().nullable(),
  // P1-13: resolved server-side (PermissionsService.hasPermission against
  // "pos.discount.approve") rather than synced as a raw permission list —
  // the offline PIN check (manager_pin_offline.rs) deliberately verifies
  // only the PIN itself, never a role permission, so an offline approval
  // flow needs this to know a correct PIN actually belongs to someone
  // authorized to approve, not just someone with a PIN set at all.
  canApproveDiscount: z.boolean(),
  // P1-13: same resolution and the same reasoning as canApproveDiscount
  // above, for the void/refund offline approval flows
  // (manager_pin_offline.rs's verify_pin_for_void_approval/
  // verify_pin_for_refund_approval).
  canApproveVoid: z.boolean(),
  canApproveRefund: z.boolean(),
});
export type SnapshotStaffMember = z.infer<typeof SnapshotStaffMemberSchema>;

export const SnapshotBranchSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  timezone: z.string(),
  status: z.enum(["active", "inactive"]),
});
export type SnapshotBranch = z.infer<typeof SnapshotBranchSchema>;

/**
 * P2-11: a terminal's menu cache — scoped to the one branch the requesting
 * device is paired to (unlike branches/staff above, which stay restaurant-
 * wide). Categories/products/variants are already filtered to active status
 * and, for products, to availability at this branch (P2-01's
 * product_branch_availability exclusion list) — the terminal doesn't need
 * to re-apply either filter itself.
 *
 * `prices` is a flattened, already-resolved price per (item, orderType) —
 * computed server-side by the same PriceResolutionService (P2-04) the admin
 * preview endpoint uses, not re-derived offline. This is a deliberate choice:
 * rule 3 only requires the terminal to use "the signed, versioned price list
 * synced from the server," not to re-implement price-list resolution logic
 * in Rust. Each entry still carries which list/version produced it, so the
 * server's later reconciliation of a synced sale (rule 3) has something to
 * check against. Missing an entry for an (item, orderType) pair means
 * exactly what PriceResolutionService.resolvePrice returning null means:
 * nothing has been priced for that combination yet, not an error.
 *
 * P2-12 adds modifier groups/options and their product attachments below —
 * the cart UI needs to know what's offered on a product, and at what price,
 * before it can let a cashier select one. Combos remain out of scope — no
 * combo-aware cart flow exists yet.
 */
export const SnapshotMenuCategorySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  sortOrder: z.number().int(),
});
export type SnapshotMenuCategory = z.infer<typeof SnapshotMenuCategorySchema>;

export const SnapshotMenuProductSchema = z.object({
  id: z.string().uuid(),
  categoryId: z.string().uuid(),
  name: z.string(),
  sku: z.string().nullable(),
  barcode: z.string().nullable(),
  imageUrl: z.string().nullable(),
  sortOrder: z.number().int(),
});
export type SnapshotMenuProduct = z.infer<typeof SnapshotMenuProductSchema>;

export const SnapshotMenuVariantSchema = z.object({
  id: z.string().uuid(),
  productId: z.string().uuid(),
  name: z.string(),
  sku: z.string().nullable(),
  barcode: z.string().nullable(),
  sortOrder: z.number().int(),
});
export type SnapshotMenuVariant = z.infer<typeof SnapshotMenuVariantSchema>;

const MINOR_UNITS_PATTERN = /^-?\d+$/;

export const SnapshotMenuPriceSchema = z
  .object({
    productId: z.string().uuid().optional(),
    variantId: z.string().uuid().optional(),
    modifierOptionId: z.string().uuid().optional(),
    orderType: OrderTypeSchema,
    unitPriceMinor: z.string().regex(MINOR_UNITS_PATTERN, "unitPriceMinor must be an integer string"),
    currency: z.string().length(3),
    priceListId: z.string().uuid(),
    priceListVersion: z.number().int(),
  })
  .refine((data) => exactlyOneOfThree(data.productId, data.variantId, data.modifierOptionId), {
    message: "exactly one of productId, variantId or modifierOptionId must be set",
    path: ["productId"],
  });
export type SnapshotMenuPrice = z.infer<typeof SnapshotMenuPriceSchema>;

export const SnapshotModifierGroupSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  minSelections: z.number().int(),
  maxSelections: z.number().int().nullable(),
  sortOrder: z.number().int(),
});
export type SnapshotModifierGroup = z.infer<typeof SnapshotModifierGroupSchema>;

export const SnapshotModifierOptionSchema = z.object({
  id: z.string().uuid(),
  modifierGroupId: z.string().uuid(),
  name: z.string(),
  sortOrder: z.number().int(),
});
export type SnapshotModifierOption = z.infer<typeof SnapshotModifierOptionSchema>;

export const SnapshotProductModifierGroupSchema = z.object({
  productId: z.string().uuid(),
  modifierGroupId: z.string().uuid(),
  sortOrder: z.number().int(),
});
export type SnapshotProductModifierGroup = z.infer<typeof SnapshotProductModifierGroupSchema>;

export const SnapshotAppliedTaxRuleSchema = z.object({
  name: z.string(),
  rateBasisPoints: z.number().int(),
});
export type SnapshotAppliedTaxRule = z.infer<typeof SnapshotAppliedTaxRuleSchema>;

/**
 * P2-45: one entry per order type, already resolved server-side
 * (TaxRulesService/TaxSettingsService/ServiceChargeSettingsService, P2-05) —
 * same "resolve once, sync the result" pattern `prices` above already uses,
 * so an offline invoice (packages/domain's computeCharges, given this config
 * plus a subtotal) produces exactly the number the server would have. Rule
 * 3 only requires the terminal to use what's synced, not to re-implement
 * rule-matching/resolution logic itself.
 */
export const SnapshotTaxConfigSchema = z.object({
  orderType: OrderTypeSchema,
  pricingMode: z.enum(["inclusive", "exclusive"]),
  taxRateBasisPoints: z.number().int(),
  appliedTaxRules: z.array(SnapshotAppliedTaxRuleSchema),
  serviceChargeRateBasisPoints: z.number().int().nullable(),
  serviceChargeIsTaxable: z.boolean().nullable(),
});
export type SnapshotTaxConfig = z.infer<typeof SnapshotTaxConfigSchema>;

export const SnapshotMenuSchema = z.object({
  branchId: z.string().uuid(),
  categories: z.array(SnapshotMenuCategorySchema),
  products: z.array(SnapshotMenuProductSchema),
  variants: z.array(SnapshotMenuVariantSchema),
  prices: z.array(SnapshotMenuPriceSchema),
  modifierGroups: z.array(SnapshotModifierGroupSchema),
  modifierOptions: z.array(SnapshotModifierOptionSchema),
  productModifierGroups: z.array(SnapshotProductModifierGroupSchema),
  taxConfig: z.array(SnapshotTaxConfigSchema),
});
export type SnapshotMenu = z.infer<typeof SnapshotMenuSchema>;

/**
 * P1-13 (offline half): this restaurant's discount reason codes and its
 * own-authority limit (discounts.ts's own DiscountReasonCodeSchema/
 * DiscountLimitsSchema, restated here rather than reused directly since
 * this is the synced-down shape, not the admin CRUD response shape —
 * e.g. only active reason codes are worth offering a cashier offline).
 * Restaurant-wide, same as staff/branches above, not branch-scoped like
 * `menu` — discount_limit_settings/discount_reason_codes have no
 * branchId column at all.
 */
export const SnapshotDiscountReasonCodeSchema = z.object({
  code: z.string(),
  label: z.string(),
});
export type SnapshotDiscountReasonCode = z.infer<typeof SnapshotDiscountReasonCodeSchema>;

export const SnapshotDiscountSettingsSchema = z.object({
  reasonCodes: z.array(SnapshotDiscountReasonCodeSchema),
  maxUnapprovedPercentBasisPoints: z.number().int().nullable(),
  maxUnapprovedAmountMinor: z.string().regex(MINOR_UNITS_PATTERN, "maxUnapprovedAmountMinor must be an integer string").nullable(),
});
export type SnapshotDiscountSettings = z.infer<typeof SnapshotDiscountSettingsSchema>;

/**
 * P1-13 (offline half): this restaurant's void and refund reason codes —
 * same "only active codes are worth offering offline" reasoning as
 * SnapshotDiscountSettingsSchema above. Neither carries an own-authority
 * limit: a void only needs approval once the item's already been fired
 * (manager_pin_offline.rs decides that from local fired-state, not from a
 * synced threshold), and a refund always needs approval — there's no
 * "limit" concept for either, unlike a discount's.
 */
export const SnapshotVoidReasonCodeSchema = z.object({
  code: z.string(),
  label: z.string(),
});
export type SnapshotVoidReasonCode = z.infer<typeof SnapshotVoidReasonCodeSchema>;

export const SnapshotVoidSettingsSchema = z.object({
  reasonCodes: z.array(SnapshotVoidReasonCodeSchema),
});
export type SnapshotVoidSettings = z.infer<typeof SnapshotVoidSettingsSchema>;

export const SnapshotRefundReasonCodeSchema = z.object({
  code: z.string(),
  label: z.string(),
});
export type SnapshotRefundReasonCode = z.infer<typeof SnapshotRefundReasonCodeSchema>;

export const SnapshotRefundSettingsSchema = z.object({
  reasonCodes: z.array(SnapshotRefundReasonCodeSchema),
});
export type SnapshotRefundSettings = z.infer<typeof SnapshotRefundSettingsSchema>;

export const SnapshotContentSchema = z.object({
  restaurantId: z.string().uuid(),
  restaurantName: z.string(),
  branches: z.array(SnapshotBranchSchema),
  staff: z.array(SnapshotStaffMemberSchema),
  menu: SnapshotMenuSchema,
  discountSettings: SnapshotDiscountSettingsSchema,
  voidSettings: SnapshotVoidSettingsSchema,
  refundSettings: SnapshotRefundSettingsSchema,
});
export type SnapshotContent = z.infer<typeof SnapshotContentSchema>;

// contentJson is the exact, already-serialized SnapshotContent — signature is
// computed over these bytes directly, never a re-encoding of the parsed object
// (see snapshot-signing.ts for why).
export const SyncSnapshotResponseSchema = z.object({
  version: z.string(),
  contentJson: z.string(),
  signature: z.string(),
});
export type SyncSnapshotResponse = z.infer<typeof SyncSnapshotResponseSchema>;

export const SnapshotPublicKeyResponseSchema = z.object({
  publicKeyPem: z.string(),
});
export type SnapshotPublicKeyResponse = z.infer<typeof SnapshotPublicKeyResponseSchema>;
