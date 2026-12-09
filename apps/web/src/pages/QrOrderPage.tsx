import { useMemo, useState, type ReactElement } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { PlaceQrOrderItem, PublicMenu, PublicMenuProduct, PublicModifierGroup, QrOrderConfirmation } from "@mezbaan/contracts";
import { PublicApiError, publicApiRequest } from "../lib/public-api-client.js";
import { formatMoney } from "../lib/format-money.js";
import { CartIcon, CheckCircleIcon } from "../components/icons.js";

interface CartLine {
  key: string;
  productId?: string;
  variantId?: string;
  name: string;
  unitPriceMinor: string;
  currency: string;
  quantity: number;
  modifierNames: string[];
  modifierOptionIds: string[];
  notes?: string;
}

function computeUnitPriceMinor(product: PublicMenuProduct, variantId: string | null, selectedModifiers: Record<string, string[]>): bigint {
  const variant = variantId ? product.variants.find((v) => v.id === variantId) : undefined;
  let total = variant ? BigInt(variant.unitPriceMinor) : BigInt(product.unitPriceMinor ?? "0");
  for (const group of product.modifierGroups) {
    for (const optionId of selectedModifiers[group.id] ?? []) {
      const option = group.options.find((o) => o.id === optionId);
      if (option) total += BigInt(option.unitPriceMinor);
    }
  }
  return total;
}

function groupIsSatisfied(group: PublicModifierGroup, selected: string[]): boolean {
  return selected.length >= group.minSelections;
}

/**
 * P4-01/P4-02: the customer's own screen after scanning a table's QR code —
 * browse the branch's already-priced public menu, build a cart, and place
 * the order. Every price shown here came from the server's own
 * `/qr/:qrToken/menu` response; nothing here invents or edits a price
 * (rule 3) — placing the order sends only quantities/selections, and the
 * confirmation's totalMinor is the server's own recomputed figure, not a
 * client-side sum.
 */
export function QrOrderPage({ qrToken }: { qrToken: string }): ReactElement {
  const [cart, setCart] = useState<Record<string, CartLine>>({});
  const [view, setView] = useState<"menu" | "cart">("menu");
  const [builderProduct, setBuilderProduct] = useState<PublicMenuProduct | null>(null);
  const [builderVariantId, setBuilderVariantId] = useState<string | null>(null);
  const [builderModifiers, setBuilderModifiers] = useState<Record<string, string[]>>({});
  const [builderQuantity, setBuilderQuantity] = useState(1);
  const [builderNotes, setBuilderNotes] = useState("");
  const [confirmation, setConfirmation] = useState<{ result: QrOrderConfirmation; lines: CartLine[] } | null>(null);

  const menuQuery = useQuery({
    queryKey: ["qr-menu", qrToken],
    queryFn: () => publicApiRequest<PublicMenu>(`/qr/${encodeURIComponent(qrToken)}/menu`),
    retry: false,
  });

  const placeOrderMutation = useMutation({
    mutationFn: (items: PlaceQrOrderItem[]) => publicApiRequest<QrOrderConfirmation>("/qr/orders", { method: "POST", body: { qrToken, items } }),
    onSuccess: (result) => {
      setConfirmation({ result, lines: Object.values(cart) });
      setCart({});
      setView("menu");
    },
  });

  const cartLines = useMemo(() => Object.values(cart), [cart]);
  const cartItemCount = cartLines.reduce((sum, line) => sum + line.quantity, 0);
  const cartTotalMinor = cartLines.reduce((sum, line) => sum + BigInt(line.unitPriceMinor) * BigInt(line.quantity), 0n);
  const cartCurrency = cartLines[0]?.currency ?? "PKR";

  function openBuilder(product: PublicMenuProduct): void {
    setBuilderProduct(product);
    setBuilderVariantId(product.variants[0]?.id ?? null);
    setBuilderModifiers({});
    setBuilderQuantity(1);
    setBuilderNotes("");
  }

  function toggleModifier(group: PublicModifierGroup, optionId: string): void {
    setBuilderModifiers((prev) => {
      const current = prev[group.id] ?? [];
      const isSelected = current.includes(optionId);
      if (group.maxSelections === 1) {
        return { ...prev, [group.id]: isSelected ? [] : [optionId] };
      }
      if (isSelected) {
        return { ...prev, [group.id]: current.filter((id) => id !== optionId) };
      }
      if (group.maxSelections !== null && current.length >= group.maxSelections) return prev;
      return { ...prev, [group.id]: [...current, optionId] };
    });
  }

  function addBuilderToCart(): void {
    if (!builderProduct) return;
    const variant = builderVariantId ? builderProduct.variants.find((v) => v.id === builderVariantId) : undefined;
    const unitPriceMinor = computeUnitPriceMinor(builderProduct, builderVariantId, builderModifiers);
    const currency = variant?.currency ?? builderProduct.currency ?? "PKR";
    const modifierOptionIds = Object.values(builderModifiers).flat();
    const modifierNames = builderProduct.modifierGroups.flatMap((group) => (builderModifiers[group.id] ?? []).map((id) => group.options.find((o) => o.id === id)?.name ?? "").filter(Boolean));
    const notes = builderNotes.trim() || undefined;
    const name = variant ? `${builderProduct.name} (${variant.name})` : builderProduct.name;
    const key = [builderProduct.id, builderVariantId ?? "", [...modifierOptionIds].sort().join(","), notes ?? ""].join("|");

    setCart((prev) => {
      const existing = prev[key];
      if (existing) {
        return { ...prev, [key]: { ...existing, quantity: existing.quantity + builderQuantity } };
      }
      return {
        ...prev,
        [key]: {
          key,
          productId: builderVariantId ? undefined : builderProduct.id,
          variantId: builderVariantId ?? undefined,
          name,
          unitPriceMinor: unitPriceMinor.toString(),
          currency,
          quantity: builderQuantity,
          modifierNames,
          modifierOptionIds,
          notes,
        },
      };
    });
    setBuilderProduct(null);
  }

  function updateCartQuantity(key: string, delta: number): void {
    setCart((prev) => {
      const line = prev[key];
      if (!line) return prev;
      const quantity = line.quantity + delta;
      if (quantity <= 0) {
        const rest = { ...prev };
        delete rest[key];
        return rest;
      }
      return { ...prev, [key]: { ...line, quantity } };
    });
  }

  function handlePlaceOrder(): void {
    const items: PlaceQrOrderItem[] = cartLines.map((line) => ({
      productId: line.productId,
      variantId: line.variantId,
      quantity: line.quantity,
      notes: line.notes,
      modifierOptionIds: line.modifierOptionIds.length > 0 ? line.modifierOptionIds : undefined,
    }));
    placeOrderMutation.mutate(items);
  }

  if (menuQuery.isLoading) {
    return <CenteredMessage>Loading menu…</CenteredMessage>;
  }

  if (menuQuery.isError) {
    const message =
      menuQuery.error instanceof PublicApiError && menuQuery.error.statusCode === 404
        ? "This QR code isn't valid. Please ask a staff member for help."
        : "Couldn't load the menu. Please check your connection and try again.";
    return (
      <CenteredMessage>
        <>
          <p className="mb-4">{message}</p>
          <button type="button" onClick={() => menuQuery.refetch()} className="rounded-lg bg-brand-purple px-4 py-2 text-sm font-medium text-white">
            Try again
          </button>
        </>
      </CenteredMessage>
    );
  }

  const menu = menuQuery.data;
  if (!menu) return <CenteredMessage>Couldn't load the menu. Please try again.</CenteredMessage>;

  if (confirmation) {
    return <ConfirmationScreen confirmation={confirmation.result} lines={confirmation.lines} onOrderMore={() => setConfirmation(null)} />;
  }

  const hasAnyProducts = menu.categories.some((category) => category.products.length > 0);

  return (
    <div className="min-h-screen bg-slate-50 pb-28">
      <header className="bg-brand-purple px-6 py-6 text-white">
        <p className="text-sm text-white/80">{menu.branchName}</p>
        <h1 className="text-xl font-bold">{menu.restaurantName}</h1>
        <p className="mt-1 text-sm text-white/80">Table {menu.tableName}</p>
      </header>

      {view === "cart" ? (
        <CartView
          lines={cartLines}
          totalMinor={cartTotalMinor.toString()}
          currency={cartCurrency}
          isPlacing={placeOrderMutation.isPending}
          errorMessage={placeOrderMutation.isError ? (placeOrderMutation.error instanceof PublicApiError ? placeOrderMutation.error.message : "Couldn't place your order. Please try again.") : null}
          onBack={() => setView("menu")}
          onIncrement={(key) => updateCartQuantity(key, 1)}
          onDecrement={(key) => updateCartQuantity(key, -1)}
          onPlaceOrder={handlePlaceOrder}
        />
      ) : (
        <div className="mx-auto max-w-2xl px-4 py-6">
          {!hasAnyProducts && <p className="text-center text-sm text-slate-500">No items are available right now. Please ask a staff member.</p>}
          {menu.categories
            .filter((category) => category.products.length > 0)
            .map((category) => (
              <section key={category.id} className="mb-8">
                <h2 className="mb-3 text-lg font-semibold text-slate-900">{category.name}</h2>
                <div className="space-y-3">
                  {category.products.map((product) => (
                    <button
                      key={product.id}
                      type="button"
                      onClick={() => openBuilder(product)}
                      className="flex w-full items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 text-left shadow-sm transition hover:border-brand-purple"
                    >
                      <div>
                        <p className="font-medium text-slate-900">{product.name}</p>
                        <p className="mt-1 text-sm text-slate-500">
                          {product.variants.length > 0
                            ? `From ${formatMoney(product.variants[0]!.unitPriceMinor, product.variants[0]!.currency)}`
                            : product.unitPriceMinor !== null && product.currency !== null
                              ? formatMoney(product.unitPriceMinor, product.currency)
                              : "Unavailable"}
                        </p>
                      </div>
                      <span className="rounded-full bg-brand-purple px-3 py-1 text-sm font-medium text-white">Add</span>
                    </button>
                  ))}
                </div>
              </section>
            ))}
        </div>
      )}

      {view === "menu" && cartItemCount > 0 && (
        <button
          type="button"
          onClick={() => setView("cart")}
          className="fixed inset-x-4 bottom-4 mx-auto flex max-w-2xl items-center justify-between rounded-xl bg-brand-purple px-5 py-4 text-white shadow-lg"
        >
          <span className="flex items-center gap-2 font-medium">
            <CartIcon className="h-5 w-5" /> {cartItemCount} item{cartItemCount === 1 ? "" : "s"}
          </span>
          <span className="font-semibold">{formatMoney(cartTotalMinor.toString(), cartCurrency)}</span>
        </button>
      )}

      {builderProduct && (
        <ItemBuilder
          product={builderProduct}
          variantId={builderVariantId}
          selectedModifiers={builderModifiers}
          quantity={builderQuantity}
          notes={builderNotes}
          onSelectVariant={setBuilderVariantId}
          onToggleModifier={toggleModifier}
          onQuantityChange={setBuilderQuantity}
          onNotesChange={setBuilderNotes}
          onCancel={() => setBuilderProduct(null)}
          onAdd={addBuilderToCart}
        />
      )}
    </div>
  );
}

function ItemBuilder(props: {
  product: PublicMenuProduct;
  variantId: string | null;
  selectedModifiers: Record<string, string[]>;
  quantity: number;
  notes: string;
  onSelectVariant: (variantId: string) => void;
  onToggleModifier: (group: PublicModifierGroup, optionId: string) => void;
  onQuantityChange: (quantity: number) => void;
  onNotesChange: (notes: string) => void;
  onCancel: () => void;
  onAdd: () => void;
}): ReactElement {
  const { product, variantId, selectedModifiers, quantity, notes, onSelectVariant, onToggleModifier, onQuantityChange, onNotesChange, onCancel, onAdd } = props;
  const unavailable = product.variants.length === 0 && product.unitPriceMinor === null;
  const unmetGroup = product.modifierGroups.find((group) => !groupIsSatisfied(group, selectedModifiers[group.id] ?? []));
  const unitPriceMinor = computeUnitPriceMinor(product, variantId, selectedModifiers);
  const currency = (variantId ? product.variants.find((v) => v.id === variantId)?.currency : product.currency) ?? "PKR";

  return (
    <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/40" onClick={onCancel}>
      <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-5" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-semibold text-slate-900">{product.name}</h3>

        {unavailable ? (
          <p className="mt-3 text-sm text-slate-500">This item isn't available right now.</p>
        ) : (
          <>
            {product.variants.length > 0 && (
              <div className="mt-4 space-y-2">
                {product.variants.map((variant) => (
                  <label key={variant.id} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2">
                    <span className="flex items-center gap-2 text-sm text-slate-800">
                      <input type="radio" name="variant" checked={variantId === variant.id} onChange={() => onSelectVariant(variant.id)} />
                      {variant.name}
                    </span>
                    <span className="text-sm text-slate-500">{formatMoney(variant.unitPriceMinor, variant.currency)}</span>
                  </label>
                ))}
              </div>
            )}

            {product.modifierGroups.map((group) => {
              const selected = selectedModifiers[group.id] ?? [];
              return (
                <div key={group.id} className="mt-4">
                  <p className="text-sm font-medium text-slate-800">
                    {group.name}
                    <span className="ml-2 text-xs font-normal text-slate-400">
                      {group.minSelections > 0 ? `Choose ${group.minSelections}${group.maxSelections ? `-${group.maxSelections}` : "+"}` : group.maxSelections === 1 ? "Choose up to 1" : "Optional"}
                    </span>
                  </p>
                  <div className="mt-2 space-y-2">
                    {group.options.map((option) => (
                      <label key={option.id} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2">
                        <span className="flex items-center gap-2 text-sm text-slate-800">
                          <input type={group.maxSelections === 1 ? "radio" : "checkbox"} checked={selected.includes(option.id)} onChange={() => onToggleModifier(group, option.id)} />
                          {option.name}
                        </span>
                        <span className="text-sm text-slate-500">+{formatMoney(option.unitPriceMinor, option.currency)}</span>
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}

            <div className="mt-4">
              <label className="text-sm font-medium text-slate-800">Notes (optional)</label>
              <textarea
                value={notes}
                onChange={(e) => onNotesChange(e.target.value)}
                rows={2}
                placeholder="e.g. no onions"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
            </div>

            <div className="mt-5 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <button type="button" onClick={() => onQuantityChange(Math.max(1, quantity - 1))} className="h-9 w-9 rounded-full border border-slate-300 text-lg">
                  −
                </button>
                <span className="w-6 text-center font-medium">{quantity}</span>
                <button type="button" onClick={() => onQuantityChange(quantity + 1)} className="h-9 w-9 rounded-full border border-slate-300 text-lg">
                  +
                </button>
              </div>
              <button
                type="button"
                disabled={!!unmetGroup}
                onClick={onAdd}
                className="rounded-lg bg-brand-purple px-5 py-2.5 font-medium text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                Add {formatMoney((unitPriceMinor * BigInt(quantity)).toString(), currency)}
              </button>
            </div>
          </>
        )}

        <button type="button" onClick={onCancel} className="mt-4 w-full text-center text-sm text-slate-400">
          Cancel
        </button>
      </div>
    </div>
  );
}

function CartView(props: {
  lines: CartLine[];
  totalMinor: string;
  currency: string;
  isPlacing: boolean;
  errorMessage: string | null;
  onBack: () => void;
  onIncrement: (key: string) => void;
  onDecrement: (key: string) => void;
  onPlaceOrder: () => void;
}): ReactElement {
  const { lines, totalMinor, currency, isPlacing, errorMessage, onBack, onIncrement, onDecrement, onPlaceOrder } = props;

  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      <button type="button" onClick={onBack} className="mb-4 text-sm text-brand-purple">
        ← Back to menu
      </button>

      {lines.length === 0 ? (
        <p className="text-center text-sm text-slate-500">Your cart is empty.</p>
      ) : (
        <>
          <div className="space-y-3">
            {lines.map((line) => (
              <div key={line.key} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-medium text-slate-900">{line.name}</p>
                    {line.modifierNames.length > 0 && <p className="text-xs text-slate-500">{line.modifierNames.join(", ")}</p>}
                    {line.notes && <p className="text-xs italic text-slate-400">"{line.notes}"</p>}
                  </div>
                  <p className="font-medium text-slate-900">{formatMoney((BigInt(line.unitPriceMinor) * BigInt(line.quantity)).toString(), line.currency)}</p>
                </div>
                <div className="mt-3 flex items-center gap-3">
                  <button type="button" onClick={() => onDecrement(line.key)} className="h-7 w-7 rounded-full border border-slate-300 text-sm">
                    −
                  </button>
                  <span className="w-6 text-center text-sm font-medium">{line.quantity}</span>
                  <button type="button" onClick={() => onIncrement(line.key)} className="h-7 w-7 rounded-full border border-slate-300 text-sm">
                    +
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-6 flex items-center justify-between border-t border-slate-200 pt-4 text-lg font-semibold text-slate-900">
            <span>Total</span>
            <span>{formatMoney(totalMinor, currency)}</span>
          </div>

          {errorMessage && <p className="mt-3 text-sm text-brand-red">{errorMessage}</p>}

          <button
            type="button"
            disabled={isPlacing}
            onClick={onPlaceOrder}
            className="mt-4 w-full rounded-xl bg-brand-purple py-3 font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isPlacing ? "Placing order…" : "Place order"}
          </button>
        </>
      )}
    </div>
  );
}

function ConfirmationScreen({ confirmation, lines, onOrderMore }: { confirmation: QrOrderConfirmation; lines: CartLine[]; onOrderMore: () => void }): ReactElement {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-6 text-center">
      <CheckCircleIcon className="h-16 w-16 text-brand-green" />
      <h1 className="mt-4 text-xl font-bold text-slate-900">Order sent to the kitchen!</h1>
      <p className="mt-1 text-sm text-slate-500">Table {confirmation.tableName}</p>

      <div className="mt-6 w-full max-w-sm space-y-2 rounded-xl border border-slate-200 bg-white p-4 text-left">
        {lines.map((line) => (
          <div key={line.key} className="flex justify-between text-sm text-slate-700">
            <span>
              {line.quantity}× {line.name}
            </span>
          </div>
        ))}
        <div className="flex justify-between border-t border-slate-200 pt-2 text-sm font-semibold text-slate-900">
          <span>Total</span>
          <span>{formatMoney(confirmation.totalMinor, confirmation.currency)}</span>
        </div>
      </div>

      <button type="button" onClick={onOrderMore} className="mt-6 rounded-xl bg-brand-purple px-6 py-3 font-medium text-white">
        Order more
      </button>
    </div>
  );
}

function CenteredMessage({ children }: { children: ReactElement | string }): ReactElement {
  return <div className="flex min-h-screen flex-col items-center justify-center bg-white px-6 text-center text-sm text-slate-500">{children}</div>;
}
