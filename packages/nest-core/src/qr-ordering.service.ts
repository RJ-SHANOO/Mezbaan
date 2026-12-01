import { BadRequestException, HttpException, HttpStatus, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { eq, inArray } from "drizzle-orm";
import { computeOrderTotal } from "./orders.service.js";
import { schema, withTenant, type Database } from "@mezbaan/db";
import type { PlaceQrOrderItem, PublicMenu, QrOrderConfirmation, QrTable } from "@mezbaan/contracts";
import { BranchQrSettingsService } from "./branch-qr-settings.service.js";
import { DATABASE } from "./db.module.js";
import { OrderItemsService, type OrderItemRecord } from "./order-items.service.js";
import { OrdersService } from "./orders.service.js";
import { PriceResolutionService } from "./price-resolution.service.js";
import { ProductStockStatusService } from "./product-stock-status.service.js";
import { RateLimiterService } from "./rate-limiter.service.js";
import { SyncSnapshotService } from "./sync-snapshot.service.js";

export interface PlaceQrOrderParams {
  qrToken: string;
  items: PlaceQrOrderItem[];
}

interface ResolvedTableContext {
  restaurantId: string;
  restaurantName: string;
  branchId: string;
  branchName: string;
  tableId: string;
  tableName: string;
}

const TABLE_NOT_FOUND = "This QR code doesn't match a table — please ask staff for help";
const RATE_LIMITED = "Too many requests — please wait a moment and try again";
const QR_ORDERING_NOT_CONFIGURED = "QR ordering isn't set up for this branch yet";
const ITEM_HAS_NO_PRICE = "One of the items you selected isn't available right now";

const MENU_RATE_LIMIT = 120;
const MENU_RATE_WINDOW_SECONDS = 60;
const ORDER_RATE_LIMIT = 30;
const ORDER_RATE_WINDOW_SECONDS = 60;

/**
 * P4-01: the public, unauthenticated side of QR ordering — scan a table's
 * QR code, see the priced dine-in menu, place an order against that table.
 * Lives in apps/api-public specifically because it's the one surface in
 * this codebase a customer reaches with no login at all (section 5: a
 * failure here must never touch api-pos/api-admin/the rest of the
 * platform).
 */
@Injectable()
export class QrOrderingService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly syncSnapshotService: SyncSnapshotService,
    private readonly priceResolutionService: PriceResolutionService,
    private readonly productStockStatusService: ProductStockStatusService,
    private readonly branchQrSettingsService: BranchQrSettingsService,
    private readonly ordersService: OrdersService,
    private readonly orderItemsService: OrderItemsService,
    private readonly rateLimiterService: RateLimiterService,
  ) {}

  async resolveQrToken(qrToken: string): Promise<QrTable> {
    const table = await this.resolveTableContext(qrToken);
    return { restaurantName: table.restaurantName, branchName: table.branchName, tableId: table.tableId, tableName: table.tableName };
  }

  async getPublicMenu(qrToken: string): Promise<PublicMenu> {
    const table = await this.resolveTableContext(qrToken);
    await this.enforceRateLimit(table.restaurantId, "menu", MENU_RATE_LIMIT, MENU_RATE_WINDOW_SECONDS);

    const [menu, outOfStock] = await Promise.all([
      this.syncSnapshotService.getMenu(table.restaurantId, table.branchId),
      this.productStockStatusService.list({ restaurantId: table.restaurantId, branchId: table.branchId }),
    ]);
    const outOfStockProductIds = new Set(outOfStock.filter((row) => row.productId !== null).map((row) => row.productId!));
    const outOfStockVariantIds = new Set(outOfStock.filter((row) => row.variantId !== null).map((row) => row.variantId!));

    const priceByProduct = new Map<string, { unitPriceMinor: string; currency: string }>();
    const priceByVariant = new Map<string, { unitPriceMinor: string; currency: string }>();
    const priceByModifierOption = new Map<string, { unitPriceMinor: string; currency: string }>();
    for (const price of menu.prices) {
      if (price.orderType !== "dine_in") continue;
      const value = { unitPriceMinor: price.unitPriceMinor, currency: price.currency };
      if (price.productId !== undefined) priceByProduct.set(price.productId, value);
      else if (price.variantId !== undefined) priceByVariant.set(price.variantId, value);
      else if (price.modifierOptionId !== undefined) priceByModifierOption.set(price.modifierOptionId, value);
    }

    const modifierGroupsById = new Map(menu.modifierGroups.map((group) => [group.id, group]));
    const modifierOptionsByGroup = new Map<string, typeof menu.modifierOptions>();
    for (const option of menu.modifierOptions) {
      const list = modifierOptionsByGroup.get(option.modifierGroupId) ?? [];
      list.push(option);
      modifierOptionsByGroup.set(option.modifierGroupId, list);
    }
    const modifierGroupIdsByProduct = new Map<string, string[]>();
    for (const link of menu.productModifierGroups) {
      const list = modifierGroupIdsByProduct.get(link.productId) ?? [];
      list.push(link.modifierGroupId);
      modifierGroupIdsByProduct.set(link.productId, list);
    }
    const variantsByProduct = new Map<string, typeof menu.variants>();
    for (const variant of menu.variants) {
      if (outOfStockVariantIds.has(variant.id)) continue;
      const list = variantsByProduct.get(variant.productId) ?? [];
      list.push(variant);
      variantsByProduct.set(variant.productId, list);
    }

    const buildModifierGroups = (productId: string): PublicMenu["categories"][number]["products"][number]["modifierGroups"] => {
      const groupIds = modifierGroupIdsByProduct.get(productId) ?? [];
      const groups: PublicMenu["categories"][number]["products"][number]["modifierGroups"] = [];
      for (const groupId of groupIds) {
        const group = modifierGroupsById.get(groupId);
        if (!group) continue;
        const options = (modifierOptionsByGroup.get(groupId) ?? []).flatMap((option) => {
          const price = priceByModifierOption.get(option.id);
          return price ? [{ id: option.id, name: option.name, unitPriceMinor: price.unitPriceMinor, currency: price.currency }] : [];
        });
        groups.push({ id: group.id, name: group.name, minSelections: group.minSelections, maxSelections: group.maxSelections, options });
      }
      return groups;
    };

    const categories: PublicMenu["categories"] = [];
    for (const category of menu.categories) {
      const products: PublicMenu["categories"][number]["products"] = [];
      for (const product of menu.products) {
        if (product.categoryId !== category.id) continue;
        if (outOfStockProductIds.has(product.id)) continue;

        const directPrice = priceByProduct.get(product.id) ?? null;
        const variants = (variantsByProduct.get(product.id) ?? []).flatMap((variant) => {
          const price = priceByVariant.get(variant.id);
          return price ? [{ id: variant.id, name: variant.name, unitPriceMinor: price.unitPriceMinor, currency: price.currency }] : [];
        });
        // Rule 3/6: never show an item with no server-resolved price at all — nothing for a customer to order it at.
        if (!directPrice && variants.length === 0) continue;

        products.push({
          id: product.id,
          name: product.name,
          imageUrl: product.imageUrl,
          unitPriceMinor: directPrice?.unitPriceMinor ?? null,
          currency: directPrice?.currency ?? null,
          variants,
          modifierGroups: buildModifierGroups(product.id),
        });
      }
      if (products.length > 0) categories.push({ id: category.id, name: category.name, products });
    }

    return { restaurantName: table.restaurantName, branchName: table.branchName, tableName: table.tableName, categories };
  }

  async placeOrder(params: PlaceQrOrderParams): Promise<QrOrderConfirmation> {
    const table = await this.resolveTableContext(params.qrToken);
    await this.enforceRateLimit(table.restaurantId, "order", ORDER_RATE_LIMIT, ORDER_RATE_WINDOW_SECONDS);

    const qrSettings = await this.branchQrSettingsService.get({ restaurantId: table.restaurantId, branchId: table.branchId });
    if (!qrSettings?.qrOrderActorUserId) throw new BadRequestException(QR_ORDERING_NOT_CONFIGURED);
    const actorUserId = qrSettings.qrOrderActorUserId;

    const tab = await this.ordersService.getTableTab({ restaurantId: table.restaurantId, tableId: table.tableId });
    let orderId: string;
    let currency: string;
    if (tab.order) {
      orderId = tab.order.id;
      currency = tab.order.currency;
    } else {
      const first = params.items[0]!;
      const resolved = await this.priceResolutionService.resolvePrice({
        restaurantId: table.restaurantId,
        branchId: table.branchId,
        orderType: "dine_in",
        productId: first.productId,
        variantId: first.variantId,
      });
      if (!resolved) throw new BadRequestException(ITEM_HAS_NO_PRICE);
      currency = resolved.currency;
      const order = await this.ordersService.create({
        restaurantId: table.restaurantId,
        actorUserId,
        branchId: table.branchId,
        orderType: "dine_in",
        currency,
        tableId: table.tableId,
      });
      orderId = order.id;
    }

    const addedItems: OrderItemRecord[] = [];
    for (const item of params.items) {
      const added = await this.orderItemsService.addItem({
        restaurantId: table.restaurantId,
        actorUserId,
        orderId,
        productId: item.productId,
        variantId: item.variantId,
        quantity: item.quantity,
        notes: item.notes,
        modifierOptionIds: item.modifierOptionIds,
      });
      addedItems.push(added);
    }

    // P4-02: record this placement as a reviewable submission, then either
    // fire it to the kitchen right away or leave it for a cashier to
    // approve — see qr-order-submissions.ts's own docs for why this is a
    // whole-batch unit, not per item.
    const requireCashierApproval = qrSettings.requireCashierApproval;
    await withTenant(this.db, { restaurantId: table.restaurantId }, async (tx) => {
      const submissionRows = await tx
        .insert(schema.qrOrderSubmissions)
        .values(
          requireCashierApproval
            ? { restaurantId: table.restaurantId, branchId: table.branchId, orderId }
            : { restaurantId: table.restaurantId, branchId: table.branchId, orderId, status: "approved", approvedByUserId: actorUserId, approvedAt: new Date() },
        )
        .returning({ id: schema.qrOrderSubmissions.id });
      const submission = submissionRows[0];
      if (!submission) throw new Error("placeOrder: qr_order_submissions insert returned no row");

      await tx
        .update(schema.orderItems)
        .set({ qrOrderSubmissionId: submission.id })
        .where(inArray(schema.orderItems.id, addedItems.map((item) => item.id)));
    });
    if (!requireCashierApproval) {
      await this.orderItemsService.fireItems({ restaurantId: table.restaurantId, actorUserId, orderId, itemIds: addedItems.map((item) => item.id) });
    }

    const allItems = await this.orderItemsService.list(table.restaurantId, orderId);
    const total = computeOrderTotal(allItems, currency);

    return {
      orderId,
      tableName: table.tableName,
      items: addedItems.map((item) => ({
        id: item.id,
        productId: item.productId,
        variantId: item.variantId,
        quantity: item.quantity,
        unitPriceMinor: item.unitPriceMinor.toString(),
        currency: item.currency,
        modifierOptionIds: item.modifiers.map((modifier) => modifier.modifierOptionId),
      })),
      totalMinor: total.amountMinor.toString(),
      currency: total.currency,
    };
  }

  /**
   * The one tenant-unaware read in this service: a customer arrives with
   * only a QR token, no restaurant/branch context at all — the same
   * "nothing to scope a tenant context to yet" moment P1-15's signup INSERT
   * and P1-20's pairing-code redemption each hit in their own way.
   * `qrToken`'s own uniqueness (dining-tables.ts's global unique index) is
   * what keeps this safe: the WHERE clause can only ever match the one
   * table it belongs to, so this never actually reads across a real
   * tenant boundary in practice — it just can't prove that up front the
   * way an authenticated request can.
   */
  private async resolveTableContext(qrToken: string): Promise<ResolvedTableContext> {
    const tableRows = await withTenant(this.db, { restaurantId: null, isSuperAdmin: true }, (tx) =>
      tx
        .select({
          tableId: schema.diningTables.id,
          tableName: schema.diningTables.name,
          restaurantId: schema.diningTables.restaurantId,
          branchId: schema.diningTables.branchId,
        })
        .from(schema.diningTables)
        .where(eq(schema.diningTables.qrToken, qrToken)),
    );
    const table = tableRows[0];
    if (!table) throw new NotFoundException(TABLE_NOT_FOUND);

    return withTenant(this.db, { restaurantId: table.restaurantId }, async (tx) => {
      const restaurantRows = await tx.select({ name: schema.restaurants.name }).from(schema.restaurants).where(eq(schema.restaurants.id, table.restaurantId));
      const branchRows = await tx.select({ name: schema.branches.name }).from(schema.branches).where(eq(schema.branches.id, table.branchId));
      return {
        restaurantId: table.restaurantId,
        restaurantName: restaurantRows[0]?.name ?? "",
        branchId: table.branchId,
        branchName: branchRows[0]?.name ?? "",
        tableId: table.tableId,
        tableName: table.tableName,
      };
    });
  }

  private async enforceRateLimit(restaurantId: string, routeTag: string, limit: number, windowSeconds: number): Promise<void> {
    const withinLimit = await this.rateLimiterService.checkAndConsume(`qr:${routeTag}:${restaurantId}`, limit, windowSeconds);
    if (!withinLimit) throw new HttpException(RATE_LIMITED, HttpStatus.TOO_MANY_REQUESTS);
  }
}
