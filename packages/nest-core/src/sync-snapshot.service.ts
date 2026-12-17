import { Inject, Injectable } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import type { OrderType, SnapshotContent, SnapshotDiscountSettings, SnapshotMenu, SnapshotRefundSettings, SnapshotTaxConfig, SnapshotVoidSettings, SyncSnapshotResponse } from "@mezbaan/contracts";
import { DATABASE } from "./db.module.js";
import { DiscountsService } from "./discounts.service.js";
import { MenuSnapshotCacheService } from "./menu-snapshot-cache.service.js";
import { PermissionsService } from "./permissions.service.js";
import { PriceResolutionService } from "./price-resolution.service.js";
import { ServiceChargeSettingsService } from "./service-charge-settings.service.js";
import { signBytes } from "./snapshot-signing.js";
import { TaxRulesService } from "./tax-rules.service.js";
import { TaxSettingsService } from "./tax-settings.service.js";

// P1-13: the permissions that matter for the three offline PIN approval
// flows — see manager_pin_offline.rs's own SnapshotStaffMember docs for
// why this can't just be "a valid PIN".
const DISCOUNT_APPROVE_PERMISSION = "pos.discount.approve";
const VOID_APPROVE_PERMISSION = "pos.void.approve";
const REFUND_APPROVE_PERMISSION = "billing.refund.approve";

const ORDER_TYPES: readonly OrderType[] = ["dine_in", "takeaway", "delivery"];

/**
 * Downstream sync (P1-27): builds a versioned, signed snapshot of whatever a
 * terminal needs to keep working offline. Staff/branches stay restaurant-
 * wide (unchanged since P1-27); the menu section added here (P2-11) is
 * scoped to the one branch the requesting device is paired to — see
 * SnapshotMenuSchema in contracts for why.
 *
 * Signed over contentJson's exact bytes (see snapshot-signing.ts) so the client
 * verifies against the literal string it received — never a re-serialization of
 * the parsed object, which Rust and JS wouldn't promise byte-for-byte anyway.
 */
@Injectable()
export class SyncSnapshotService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly priceResolutionService: PriceResolutionService,
    private readonly menuSnapshotCacheService: MenuSnapshotCacheService,
    private readonly taxRulesService: TaxRulesService,
    private readonly taxSettingsService: TaxSettingsService,
    private readonly serviceChargeSettingsService: ServiceChargeSettingsService,
    private readonly permissionsService: PermissionsService,
    private readonly discountsService: DiscountsService,
  ) {}

  async buildSnapshot(restaurantId: string, branchId: string): Promise<SyncSnapshotResponse> {
    const content = await this.loadContent(restaurantId, branchId);
    const contentJson = JSON.stringify(content);
    return {
      version: new Date().toISOString(),
      contentJson,
      signature: signBytes(contentJson),
    };
  }

  private async loadContent(restaurantId: string, branchId: string): Promise<SnapshotContent> {
    const { restaurantName, branches, staff } = await withTenant(this.db, { restaurantId }, async (tx) => {
      const restaurantRows = await tx.select({ name: schema.restaurants.name }).from(schema.restaurants).where(eq(schema.restaurants.id, restaurantId));
      const restaurantName = restaurantRows[0]?.name ?? "";

      const branches = await tx
        .select({ id: schema.branches.id, name: schema.branches.name, timezone: schema.branches.timezone, status: schema.branches.status })
        .from(schema.branches);

      const staff = await tx
        .select({
          id: schema.users.id,
          displayName: schema.users.displayName,
          email: schema.users.email,
          roleKey: schema.roles.key,
          branchId: schema.users.branchId,
          status: schema.users.status,
          pinHash: schema.managerPins.pinHash,
        })
        .from(schema.users)
        .innerJoin(schema.roles, eq(schema.users.roleId, schema.roles.id))
        .leftJoin(schema.managerPins, eq(schema.managerPins.userId, schema.users.id));

      return { restaurantName, branches, staff: staff.map((row) => ({ ...row, pinHash: row.pinHash ?? null })) };
    });

    // One set of hasPermission checks per distinct roleKey, not per staff
    // member — there are only ever 5 fixed roles (P1-09), so this is cheap
    // regardless, but there's no reason to re-ask the same question once
    // per person.
    const distinctRoleKeys = [...new Set(staff.map((member) => member.roleKey))];
    const approvalFlagsByRole = new Map(
      await Promise.all(
        distinctRoleKeys.map(async (roleKey) => {
          const [canApproveDiscount, canApproveVoid, canApproveRefund] = await Promise.all([
            this.permissionsService.hasPermission(roleKey, DISCOUNT_APPROVE_PERMISSION),
            this.permissionsService.hasPermission(roleKey, VOID_APPROVE_PERMISSION),
            this.permissionsService.hasPermission(roleKey, REFUND_APPROVE_PERMISSION),
          ]);
          return [roleKey, { canApproveDiscount, canApproveVoid, canApproveRefund }] as const;
        }),
      ),
    );
    const noApprovals = { canApproveDiscount: false, canApproveVoid: false, canApproveRefund: false };
    const staffWithApproval = staff.map((member) => ({ ...member, ...(approvalFlagsByRole.get(member.roleKey) ?? noApprovals) }));

    const menu = await this.loadMenu(restaurantId, branchId);
    const discountSettings = await this.loadDiscountSettings(restaurantId);
    const voidSettings = await this.loadVoidSettings(restaurantId);
    const refundSettings = await this.loadRefundSettings(restaurantId);
    return { restaurantId, restaurantName, branches, staff: staffWithApproval, menu, discountSettings, voidSettings, refundSettings };
  }

  /** P1-13 (offline half): only active reason codes are worth offering a
   * cashier offline — mirrors requireActiveReasonCode's own online check
   * (DiscountsService), which an inactive code would fail anyway. */
  private async loadDiscountSettings(restaurantId: string): Promise<SnapshotDiscountSettings> {
    const [reasonCodes, limits] = await Promise.all([this.discountsService.listReasonCodes(restaurantId), this.discountsService.getLimits(restaurantId)]);
    return {
      reasonCodes: reasonCodes.filter((code) => code.isActive).map((code) => ({ code: code.code, label: code.label })),
      maxUnapprovedPercentBasisPoints: limits.maxUnapprovedPercentBasisPoints,
      maxUnapprovedAmountMinor: limits.maxUnapprovedAmountMinor?.toString() ?? null,
    };
  }

  /** P1-13 (offline half): queries `void_reason_codes` directly rather than
   * going through VoidsService — that service's own constructor pulls in
   * RecipesService/StockLedgerService/InventoryBatchesService for its
   * online stock-disposition logic, none of which this snapshot (just the
   * active reason codes) has any use for. Same "only active codes are
   * worth syncing offline" reasoning as loadDiscountSettings. */
  private async loadVoidSettings(restaurantId: string): Promise<SnapshotVoidSettings> {
    const codes = await withTenant(this.db, { restaurantId }, (tx) =>
      tx.select({ code: schema.voidReasonCodes.code, label: schema.voidReasonCodes.label, isActive: schema.voidReasonCodes.isActive }).from(schema.voidReasonCodes),
    );
    return { reasonCodes: codes.filter((code) => code.isActive).map((code) => ({ code: code.code, label: code.label })) };
  }

  /** Same reasoning as loadVoidSettings above, for `refund_reason_codes`. */
  private async loadRefundSettings(restaurantId: string): Promise<SnapshotRefundSettings> {
    const codes = await withTenant(this.db, { restaurantId }, (tx) =>
      tx.select({ code: schema.refundReasonCodes.code, label: schema.refundReasonCodes.label, isActive: schema.refundReasonCodes.isActive }).from(schema.refundReasonCodes),
    );
    return { reasonCodes: codes.filter((code) => code.isActive).map((code) => ({ code: code.code, label: code.label })) };
  }

  /** P4-01: the same cached, priced menu computation `buildSnapshot` uses
   * internally, exposed directly for a live public JSON API that has no
   * use for the outer signed-snapshot envelope (that's for an offline
   * terminal to verify integrity of a pulled file; a public menu request
   * is already over authenticated HTTPS and never persisted). */
  async getMenu(restaurantId: string, branchId: string): Promise<SnapshotMenu> {
    return this.loadMenu(restaurantId, branchId);
  }

  /** P2-43: the expensive half — a full catalog read plus an N+1-shaped
   * price-resolution loop over every product/variant/modifier-option
   * across all three order types — is skipped entirely on a cache hit.
   * `MenuSnapshotCacheService` fails soft on its own, so a Redis miss or
   * outage here is indistinguishable from "nothing cached yet": this
   * always falls through to a fresh, correct computation either way. */
  private async loadMenu(restaurantId: string, branchId: string): Promise<SnapshotMenu> {
    const cached = await this.menuSnapshotCacheService.get(restaurantId, branchId);
    if (cached) return cached;

    const menu = await this.computeMenu(restaurantId, branchId);
    await this.menuSnapshotCacheService.set(restaurantId, branchId, menu);
    return menu;
  }

  private async computeMenu(restaurantId: string, branchId: string): Promise<SnapshotMenu> {
    const { categories, products, variants, modifierGroups, modifierOptions, productModifierGroups } = await withTenant(this.db, { restaurantId }, async (tx) => {
      const categories = await tx
        .select({ id: schema.categories.id, name: schema.categories.name, sortOrder: schema.categories.sortOrder })
        .from(schema.categories)
        .where(eq(schema.categories.status, "active"));

      const allActiveProducts = await tx
        .select({
          id: schema.products.id,
          categoryId: schema.products.categoryId,
          name: schema.products.name,
          sku: schema.products.sku,
          barcode: schema.products.barcode,
          imageUrl: schema.products.imageUrl,
          sortOrder: schema.products.sortOrder,
        })
        .from(schema.products)
        .where(eq(schema.products.status, "active"));

      // product_branch_availability is an exclusion list (P2-01) — a row only
      // exists to record an override, so "available" here still has to be read
      // off the row, not assumed from its mere presence.
      const overrides = await tx
        .select({ productId: schema.productBranchAvailability.productId, available: schema.productBranchAvailability.available })
        .from(schema.productBranchAvailability)
        .where(eq(schema.productBranchAvailability.branchId, branchId));
      const unavailableProductIds = new Set(overrides.filter((row) => !row.available).map((row) => row.productId));

      const products = allActiveProducts.filter((product) => !unavailableProductIds.has(product.id));

      const variants =
        products.length === 0
          ? []
          : await tx.select({
              id: schema.productVariants.id,
              productId: schema.productVariants.productId,
              name: schema.productVariants.name,
              sku: schema.productVariants.sku,
              barcode: schema.productVariants.barcode,
              sortOrder: schema.productVariants.sortOrder,
            }).from(schema.productVariants).where(eq(schema.productVariants.status, "active"));

      const filteredVariants = variants.filter((variant) => products.some((product) => product.id === variant.productId));

      const productModifierGroups =
        products.length === 0
          ? []
          : await tx
              .select({
                productId: schema.productModifierGroups.productId,
                modifierGroupId: schema.productModifierGroups.modifierGroupId,
                sortOrder: schema.productModifierGroups.sortOrder,
              })
              .from(schema.productModifierGroups);
      const attachedModifierGroupIds = new Set(
        productModifierGroups.filter((row) => products.some((product) => product.id === row.productId)).map((row) => row.modifierGroupId),
      );
      const filteredProductModifierGroups = productModifierGroups.filter((row) => attachedModifierGroupIds.has(row.modifierGroupId));

      const modifierGroups =
        attachedModifierGroupIds.size === 0
          ? []
          : (
              await tx
                .select({
                  id: schema.modifierGroups.id,
                  name: schema.modifierGroups.name,
                  minSelections: schema.modifierGroups.minSelections,
                  maxSelections: schema.modifierGroups.maxSelections,
                  sortOrder: schema.modifierGroups.sortOrder,
                })
                .from(schema.modifierGroups)
                .where(eq(schema.modifierGroups.status, "active"))
            ).filter((group) => attachedModifierGroupIds.has(group.id));

      const modifierOptions =
        modifierGroups.length === 0
          ? []
          : (
              await tx
                .select({
                  id: schema.modifierOptions.id,
                  modifierGroupId: schema.modifierOptions.modifierGroupId,
                  name: schema.modifierOptions.name,
                  sortOrder: schema.modifierOptions.sortOrder,
                })
                .from(schema.modifierOptions)
                .where(eq(schema.modifierOptions.status, "active"))
            ).filter((option) => modifierGroups.some((group) => group.id === option.modifierGroupId));

      return {
        categories,
        products,
        variants: filteredVariants,
        modifierGroups,
        modifierOptions,
        productModifierGroups: filteredProductModifierGroups,
      };
    });

    const prices: SnapshotMenu["prices"] = [];
    for (const orderType of ORDER_TYPES) {
      for (const product of products) {
        const resolved = await this.priceResolutionService.resolvePrice({ restaurantId, branchId, orderType, productId: product.id });
        if (resolved) {
          prices.push({
            productId: product.id,
            orderType,
            unitPriceMinor: resolved.unitPriceMinor.toString(),
            currency: resolved.currency,
            priceListId: resolved.priceListId,
            priceListVersion: resolved.version,
          });
        }
      }
      for (const variant of variants) {
        const resolved = await this.priceResolutionService.resolvePrice({ restaurantId, branchId, orderType, variantId: variant.id });
        if (resolved) {
          prices.push({
            variantId: variant.id,
            orderType,
            unitPriceMinor: resolved.unitPriceMinor.toString(),
            currency: resolved.currency,
            priceListId: resolved.priceListId,
            priceListVersion: resolved.version,
          });
        }
      }
      for (const option of modifierOptions) {
        const resolved = await this.priceResolutionService.resolvePrice({ restaurantId, branchId, orderType, modifierOptionId: option.id });
        if (resolved) {
          prices.push({
            modifierOptionId: option.id,
            orderType,
            unitPriceMinor: resolved.unitPriceMinor.toString(),
            currency: resolved.currency,
            priceListId: resolved.priceListId,
            priceListVersion: resolved.version,
          });
        }
      }
    }

    const taxConfig: SnapshotTaxConfig[] = [];
    for (const orderType of ORDER_TYPES) {
      const [pricingMode, appliedTaxRules, serviceChargeSetting] = await Promise.all([
        this.taxSettingsService.resolvePricingMode(restaurantId, branchId),
        this.taxRulesService.resolveApplicable({ restaurantId, branchId, orderType }),
        this.serviceChargeSettingsService.resolveApplicable({ restaurantId, branchId, orderType }),
      ]);
      taxConfig.push({
        orderType,
        pricingMode,
        taxRateBasisPoints: appliedTaxRules.reduce((sum, rule) => sum + rule.rateBasisPoints, 0),
        appliedTaxRules,
        serviceChargeRateBasisPoints: serviceChargeSetting?.rateBasisPoints ?? null,
        serviceChargeIsTaxable: serviceChargeSetting?.isTaxable ?? null,
      });
    }

    return { branchId, categories, products, variants, prices, modifierGroups, modifierOptions, productModifierGroups, taxConfig };
  }
}
