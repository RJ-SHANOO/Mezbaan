import { Fragment, useEffect, useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  Branch,
  BranchStockTransfer,
  BranchStockTransferSummaryPage,
  InventoryItem,
  Product,
  PurchaseOrderSummaryPage,
  Recipe,
  StorageLocation,
  Supplier,
  SupplierBalance,
  SupplierInvoiceMatchFlagPage,
  SupplierLedgerEntryPage,
  Unit,
} from "@mezbaan/contracts";
import { apiRequest, ApiError } from "../lib/api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { formatMoney } from "../lib/format-money.js";
import { AppShell } from "../components/AppShell.js";
import { Card } from "../components/Card.js";
import { InventorySubNav } from "../components/InventorySubNav.js";

const inputClass = "rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple";
const primaryButtonClass = "rounded-lg bg-brand-purple px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-purple-dark disabled:opacity-50";
const secondaryButtonClass = "rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-brand-purple hover:text-brand-purple disabled:opacity-50";

function ErrorNote({ error }: { error: unknown }): ReactElement | null {
  if (!error) return null;
  return <p className="mt-3 text-sm text-brand-red">{error instanceof ApiError ? error.message : "Something went wrong."}</p>;
}

interface RecipeLine {
  itemId: string;
  quantity: string;
  unitId: string;
}

function RecipesSection({ token, items, units }: { token: string | null; items: InventoryItem[]; units: Unit[] }): ReactElement {
  const productsQuery = useQuery({ queryKey: ["products"], queryFn: () => apiRequest<Product[]>("/products", { token }), enabled: token !== null });
  const [productId, setProductId] = useState("");
  const [lines, setLines] = useState<RecipeLine[]>([{ itemId: "", quantity: "", unitId: "" }]);

  const recipeQuery = useQuery({
    queryKey: ["recipe", productId],
    queryFn: () => apiRequest<Recipe>(`/recipes?productId=${productId}`, { token }).catch((error: unknown) => {
      if (error instanceof ApiError && error.statusCode === 404) return null;
      throw error;
    }),
    enabled: token !== null && productId !== "",
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      apiRequest<Recipe>("/recipes", {
        method: "PUT",
        body: { productId, items: lines.filter((l) => l.itemId && l.quantity && l.unitId).map((l) => ({ itemId: l.itemId, quantity: Number(l.quantity), unitId: l.unitId })) },
        token,
      }),
    onSuccess: (recipe) => {
      void recipeQuery.refetch();
      setLines(recipe.items.map((i) => ({ itemId: i.itemId, quantity: String(i.quantity), unitId: i.unitId })));
    },
  });

  function loadExisting(): void {
    const existing = recipeQuery.data;
    if (existing) setLines(existing.items.map((i) => ({ itemId: i.itemId, quantity: String(i.quantity), unitId: i.unitId })));
    else setLines([{ itemId: "", quantity: "", unitId: "" }]);
  }

  function updateLine(index: number, patch: Partial<RecipeLine>): void {
    setLines((current) => current.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  }

  const itemName = (id: string): string => items.find((i) => i.id === id)?.name ?? id.slice(0, 8);
  const unitAbbr = (id: string): string => units.find((u) => u.id === id)?.abbreviation ?? "";

  return (
    <Card title="Recipes (ingredients per product)">
      <label className="mb-3 block space-y-1">
        <span className="block text-sm font-medium text-slate-700">Product</span>
        <select
          value={productId}
          onChange={(e) => {
            setProductId(e.target.value);
            setLines([{ itemId: "", quantity: "", unitId: "" }]);
          }}
          className={inputClass}
        >
          <option value="">Select…</option>
          {(productsQuery.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>

      {productId && (
        <>
          {recipeQuery.isSuccess && recipeQuery.data && lines.every((l) => !l.itemId) && (
            <button type="button" onClick={loadExisting} className="mb-3 text-xs text-brand-purple hover:underline">
              Load existing recipe ({recipeQuery.data.items.length} ingredient(s), v{recipeQuery.data.version})
            </button>
          )}
          {recipeQuery.isSuccess && !recipeQuery.data && <p className="mb-3 text-xs text-slate-500">No recipe set for this product yet.</p>}

          {lines.map((line, index) => (
            <div key={index} className="mb-2 flex flex-wrap items-end gap-3">
              <label className="space-y-1">
                <span className="block text-xs font-medium text-slate-700">Ingredient</span>
                <select value={line.itemId} onChange={(e) => updateLine(index, { itemId: e.target.value })} className={inputClass}>
                  <option value="">Select…</option>
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="block text-xs font-medium text-slate-700">Quantity</span>
                <input value={line.quantity} onChange={(e) => updateLine(index, { quantity: e.target.value })} type="number" step="any" className={`${inputClass} w-24`} />
              </label>
              <label className="space-y-1">
                <span className="block text-xs font-medium text-slate-700">Unit</span>
                <select value={line.unitId} onChange={(e) => updateLine(index, { unitId: e.target.value })} className={inputClass}>
                  <option value="">Select…</option>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.abbreviation}
                    </option>
                  ))}
                </select>
              </label>
              {lines.length > 1 && (
                <button type="button" onClick={() => setLines((c) => c.filter((_, i) => i !== index))} className="text-xs text-brand-red hover:underline">
                  Remove
                </button>
              )}
            </div>
          ))}
          <button type="button" onClick={() => setLines((c) => [...c, { itemId: "", quantity: "", unitId: "" }])} className="mb-3 text-xs text-brand-purple hover:underline">
            + Add ingredient
          </button>
          <div>
            <button type="button" disabled={saveMutation.isPending} onClick={() => saveMutation.mutate()} className={primaryButtonClass}>
              {saveMutation.isPending ? "Saving…" : "Save recipe"}
            </button>
          </div>
          <ErrorNote error={saveMutation.error} />

          {recipeQuery.data && (
            <ul className="mt-4 divide-y divide-slate-100 text-sm">
              {recipeQuery.data.items.map((i) => (
                <li key={i.id} className="flex justify-between py-1.5">
                  <span className="text-slate-900">{itemName(i.itemId)}</span>
                  <span className="tabular-nums text-slate-600">
                    {i.quantity} {unitAbbr(i.unitId)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  );
}

function ProductionBatchesSection({ items, locations, token }: { items: InventoryItem[]; locations: StorageLocation[]; token: string | null }): ReactElement {
  const queryClient = useQueryClient();
  const semiFinishedItems = items.filter((i) => i.itemType === "semi_finished");
  const [form, setForm] = useState({ semiFinishedItemId: "", batchQuantity: "", consumptionStorageLocationId: "", outputStorageLocationId: "" });

  const recordMutation = useMutation({
    mutationFn: () =>
      apiRequest("/production-batches", {
        method: "POST",
        body: {
          semiFinishedItemId: form.semiFinishedItemId,
          batchQuantity: Number(form.batchQuantity),
          consumptionStorageLocationId: form.consumptionStorageLocationId,
          outputStorageLocationId: form.outputStorageLocationId,
        },
        token,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["reports", "stock-on-hand"] });
      setForm({ semiFinishedItemId: "", batchQuantity: "", consumptionStorageLocationId: "", outputStorageLocationId: "" });
    },
  });

  return (
    <Card title="Production batches">
      {semiFinishedItems.length === 0 ? (
        <p className="text-sm text-slate-500">
          No semi-finished items yet — mark an inventory item&apos;s type as &quot;Semi-finished&quot; on the Catalog tab (e.g. a house-made sauce) and give it a recipe above to produce
          batches of it.
        </p>
      ) : (
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            recordMutation.mutate();
          }}
          className="flex flex-wrap items-end gap-3"
        >
          <label className="space-y-1">
            <span className="block text-sm font-medium text-slate-700">Semi-finished item</span>
            <select value={form.semiFinishedItemId} onChange={(e) => setForm({ ...form, semiFinishedItemId: e.target.value })} required className={inputClass}>
              <option value="">Select…</option>
              {semiFinishedItems.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="block text-sm font-medium text-slate-700">Batch quantity</span>
            <input value={form.batchQuantity} onChange={(e) => setForm({ ...form, batchQuantity: e.target.value })} type="number" step="any" required className={`${inputClass} w-28`} />
          </label>
          <label className="space-y-1">
            <span className="block text-sm font-medium text-slate-700">Consume from</span>
            <select value={form.consumptionStorageLocationId} onChange={(e) => setForm({ ...form, consumptionStorageLocationId: e.target.value })} required className={inputClass}>
              <option value="">Select…</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="block text-sm font-medium text-slate-700">Output to</span>
            <select value={form.outputStorageLocationId} onChange={(e) => setForm({ ...form, outputStorageLocationId: e.target.value })} required className={inputClass}>
              <option value="">Select…</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={recordMutation.isPending} className={primaryButtonClass}>
            {recordMutation.isPending ? "Recording…" : "Record batch"}
          </button>
        </form>
      )}
      <ErrorNote error={recordMutation.error} />
    </Card>
  );
}

function SupplierInvoicesSection({ token, items }: { token: string | null; items: InventoryItem[] }): ReactElement {
  const queryClient = useQueryClient();
  const itemName = (id: string): string => items.find((i) => i.id === id)?.name ?? id.slice(0, 8);
  const posQuery = useQuery({ queryKey: ["purchase-orders"], queryFn: () => apiRequest<PurchaseOrderSummaryPage>("/purchase-orders?status=closed", { token }), enabled: token !== null });
  const flagsQuery = useQuery({ queryKey: ["supplier-invoice-match-flags"], queryFn: () => apiRequest<SupplierInvoiceMatchFlagPage>("/supplier-invoice-match-flags?reviewed=false", { token }), enabled: token !== null });

  const [purchaseOrderId, setPurchaseOrderId] = useState("");
  const poDetailQuery = useQuery({ queryKey: ["purchase-order", purchaseOrderId], queryFn: () => apiRequest(`/purchase-orders/${purchaseOrderId}`, { token }) as Promise<{ items: { id: string; itemId: string; quantity: number; unitCostMinor: string; currency: string }[] }>, enabled: token !== null && purchaseOrderId !== "" });

  // A match flag's own shape only carries purchaseOrderItemId (a PO line id,
  // not an inventory item id) — this resolves it to a real item name using
  // whichever purchase orders' details have been viewed this session, same
  // reasoning as the flag table's own "show what we can, never guess" rule.
  const [poItemToItemId, setPoItemToItemId] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!poDetailQuery.data) return;
    setPoItemToItemId((current) => {
      const next = { ...current };
      for (const item of poDetailQuery.data!.items) next[item.id] = item.itemId;
      return next;
    });
  }, [poDetailQuery.data]);
  const flagItemLabel = (purchaseOrderItemId: string): string => {
    const itemId = poItemToItemId[purchaseOrderItemId];
    return itemId ? itemName(itemId) : `PO line ${purchaseOrderItemId.slice(0, 8)}`;
  };
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [lines, setLines] = useState<Record<string, { quantity: string; unitCostMinor: string }>>({});

  const recordMutation = useMutation({
    mutationFn: () => {
      const items = Object.entries(lines)
        .filter(([, l]) => l.quantity)
        .map(([purchaseOrderItemId, l]) => ({ purchaseOrderItemId, quantity: Number(l.quantity), unitCostMinor: l.unitCostMinor }));
      const totalMinor = items.reduce((sum, i) => sum + BigInt(i.unitCostMinor) * BigInt(Math.round(Number(i.quantity))), 0n).toString();
      return apiRequest("/supplier-invoices", { method: "POST", body: { purchaseOrderId, supplierInvoiceNumber: invoiceNumber, currency: "PKR", totalMinor, items }, token });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["supplier-invoice-match-flags"] });
      setInvoiceNumber("");
      setLines({});
      setPurchaseOrderId("");
    },
  });

  const reviewMutation = useMutation({
    mutationFn: (flagId: string) => apiRequest(`/supplier-invoice-match-flags/${flagId}/review`, { method: "POST", body: {}, token }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["supplier-invoice-match-flags"] }),
  });

  return (
    <Card title="Supplier invoices (3-way matching)">
      <label className="mb-3 block space-y-1">
        <span className="block text-sm font-medium text-slate-700">Closed purchase order</span>
        <select value={purchaseOrderId} onChange={(e) => setPurchaseOrderId(e.target.value)} className={inputClass}>
          <option value="">Select…</option>
          {(posQuery.data?.items ?? []).map((po) => (
            <option key={po.id} value={po.id}>
              {new Date(po.createdAt).toLocaleDateString()} — {po.id.slice(0, 8)}
            </option>
          ))}
        </select>
      </label>

      {purchaseOrderId && poDetailQuery.data && (
        <>
          <label className="mb-3 block space-y-1">
            <span className="block text-sm font-medium text-slate-700">Supplier invoice number</span>
            <input value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} className={inputClass} />
          </label>
          {poDetailQuery.data.items.map((item) => {
            const line = lines[item.id] ?? { quantity: String(item.quantity), unitCostMinor: item.unitCostMinor };
            return (
              <div key={item.id} className="mb-2 flex flex-wrap items-end gap-3">
                <span className="w-32 text-sm font-medium text-slate-900">{itemName(item.itemId)}</span>
                <label className="space-y-1">
                  <span className="block text-xs text-slate-500">Invoiced quantity</span>
                  <input value={line.quantity} onChange={(e) => setLines((c) => ({ ...c, [item.id]: { ...line, quantity: e.target.value } }))} type="number" step="any" className={`${inputClass} w-24`} />
                </label>
                <label className="space-y-1">
                  <span className="block text-xs text-slate-500">Invoiced unit cost</span>
                  <input value={line.unitCostMinor} onChange={(e) => setLines((c) => ({ ...c, [item.id]: { ...line, unitCostMinor: e.target.value } }))} type="number" className={`${inputClass} w-28`} />
                </label>
              </div>
            );
          })}
          <button type="button" disabled={recordMutation.isPending || !invoiceNumber} onClick={() => recordMutation.mutate()} className={primaryButtonClass}>
            {recordMutation.isPending ? "Recording…" : "Record supplier invoice"}
          </button>
          <ErrorNote error={recordMutation.error} />
        </>
      )}

      {(flagsQuery.data?.items.length ?? 0) > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Unreviewed mismatch flags</p>
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-4">Item</th>
                <th className="py-2 pr-4">Mismatch</th>
                <th className="py-2 pr-4">Ordered</th>
                <th className="py-2 pr-4">Invoiced</th>
                <th className="py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {flagsQuery.data!.items.map((flag) => (
                <tr key={flag.id}>
                  <td className="py-2 pr-4 font-medium text-slate-900">{flagItemLabel(flag.purchaseOrderItemId)}</td>
                  <td className="py-2 pr-4 text-brand-red">{flag.mismatchedFields}</td>
                  <td className="py-2 pr-4 tabular-nums text-slate-600">
                    {flag.orderedQuantity} @ {formatMoney(flag.orderedUnitCostMinor, flag.currency)}
                  </td>
                  <td className="py-2 pr-4 tabular-nums text-slate-600">
                    {flag.invoicedQuantity} @ {formatMoney(flag.invoicedUnitCostMinor, flag.currency)}
                  </td>
                  <td className="py-2 text-right">
                    <button type="button" onClick={() => reviewMutation.mutate(flag.id)} disabled={reviewMutation.isPending} className={secondaryButtonClass}>
                      Mark reviewed
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function SupplierLedgerSection({ token, suppliers, branchId }: { token: string | null; suppliers: Supplier[]; branchId: string }): ReactElement {
  const queryClient = useQueryClient();
  const [supplierId, setSupplierId] = useState("");
  const balanceQuery = useQuery({
    queryKey: ["supplier-balance", supplierId],
    queryFn: () => apiRequest<SupplierBalance>(`/suppliers/${supplierId}/ledger/balance`, { token }),
    enabled: token !== null && supplierId !== "",
  });
  const ledgerQuery = useQuery({
    queryKey: ["supplier-ledger", supplierId],
    queryFn: () => apiRequest<SupplierLedgerEntryPage>(`/suppliers/${supplierId}/ledger`, { token }),
    enabled: token !== null && supplierId !== "",
  });
  const [payment, setPayment] = useState({ amountMinor: "" });
  const payMutation = useMutation({
    mutationFn: () => apiRequest(`/suppliers/${supplierId}/ledger/payments`, { method: "POST", body: { branchId, amountMinor: payment.amountMinor, currency: "PKR" }, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["supplier-balance", supplierId] });
      void queryClient.invalidateQueries({ queryKey: ["supplier-ledger", supplierId] });
      setPayment({ amountMinor: "" });
    },
  });

  return (
    <Card title="Supplier ledger">
      <label className="mb-3 block space-y-1">
        <span className="block text-sm font-medium text-slate-700">Supplier</span>
        <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className={inputClass}>
          <option value="">Select…</option>
          {suppliers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      {supplierId && (
        <>
          {balanceQuery.isSuccess && (
            <p className="mb-3 text-lg font-semibold text-slate-900">
              Outstanding balance: {balanceQuery.data.currency ? formatMoney(balanceQuery.data.balanceMinor, balanceQuery.data.currency) : "PKR 0.00"}
            </p>
          )}
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              payMutation.mutate();
            }}
            className="mb-4 flex flex-wrap items-end gap-3"
          >
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Payment amount (minor units)</span>
              <input value={payment.amountMinor} onChange={(e) => setPayment({ ...payment, amountMinor: e.target.value })} type="number" required className={`${inputClass} w-36`} />
            </label>
            <button type="submit" disabled={payMutation.isPending} className={secondaryButtonClass}>
              {payMutation.isPending ? "Recording…" : "Record payment"}
            </button>
          </form>
          <ErrorNote error={payMutation.error} />
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-4">When</th>
                <th className="py-2 pr-4">Type</th>
                <th className="py-2 pr-4">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(ledgerQuery.data?.items ?? []).map((entry) => (
                <tr key={entry.id}>
                  <td className="py-2 pr-4 text-slate-600">{new Date(entry.createdAt).toLocaleString()}</td>
                  <td className="py-2 pr-4 text-slate-600">{entry.entryType}</td>
                  <td className={`py-2 pr-4 tabular-nums font-medium ${entry.entryType === "invoice" ? "text-brand-red" : "text-brand-green"}`}>
                    {formatMoney(entry.amountMinor, entry.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Card>
  );
}

function BranchTransfersSection({ token, branches, items }: { token: string | null; branches: Branch[]; items: InventoryItem[] }): ReactElement {
  const queryClient = useQueryClient();
  const itemName = (id: string): string => items.find((i) => i.id === id)?.name ?? id.slice(0, 8);
  const transfersQuery = useQuery({ queryKey: ["branch-stock-transfers"], queryFn: () => apiRequest<BranchStockTransferSummaryPage>("/branch-stock-transfers", { token }), enabled: token !== null });

  const [form, setForm] = useState({ fromBranchId: "", toBranchId: "", fromStorageLocationId: "", toStorageLocationId: "", itemId: "", quantity: "" });
  const fromLocationsQuery = useQuery({
    queryKey: ["storage-locations", form.fromBranchId],
    queryFn: () => apiRequest<StorageLocation[]>(`/storage-locations?branchId=${form.fromBranchId}`, { token }),
    enabled: token !== null && form.fromBranchId !== "",
  });
  const toLocationsQuery = useQuery({
    queryKey: ["storage-locations", form.toBranchId],
    queryFn: () => apiRequest<StorageLocation[]>(`/storage-locations?branchId=${form.toBranchId}`, { token }),
    enabled: token !== null && form.toBranchId !== "",
  });

  const requestMutation = useMutation({
    mutationFn: () =>
      apiRequest<BranchStockTransfer>("/branch-stock-transfers", {
        method: "POST",
        body: {
          fromBranchId: form.fromBranchId,
          toBranchId: form.toBranchId,
          fromStorageLocationId: form.fromStorageLocationId,
          toStorageLocationId: form.toStorageLocationId,
          items: [{ itemId: form.itemId, quantity: Number(form.quantity) }],
        },
        token,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["branch-stock-transfers"] });
      setForm({ fromBranchId: "", toBranchId: "", fromStorageLocationId: "", toStorageLocationId: "", itemId: "", quantity: "" });
    },
  });

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const detailQuery = useQuery({ queryKey: ["branch-stock-transfer", expandedId], queryFn: () => apiRequest<BranchStockTransfer>(`/branch-stock-transfers/${expandedId}`, { token }), enabled: token !== null && expandedId !== null });

  const dispatchMutation = useMutation({
    mutationFn: (transfer: BranchStockTransfer) =>
      apiRequest(`/branch-stock-transfers/${transfer.id}/dispatch`, { method: "POST", body: { items: transfer.items.map((i) => ({ transferItemId: i.id, dispatchedQuantity: i.requestedQuantity })) }, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["branch-stock-transfers"] });
      void queryClient.invalidateQueries({ queryKey: ["branch-stock-transfer", expandedId] });
    },
  });
  const receiveMutation = useMutation({
    mutationFn: (transfer: BranchStockTransfer) =>
      apiRequest(`/branch-stock-transfers/${transfer.id}/receive`, {
        method: "POST",
        body: { items: transfer.items.map((i) => ({ transferItemId: i.id, receivedQuantity: i.dispatchedQuantity ?? 0 })) },
        token,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["branch-stock-transfers"] });
      void queryClient.invalidateQueries({ queryKey: ["branch-stock-transfer", expandedId] });
    },
  });

  return (
    <Card title="Branch stock transfers">
      {branches.length < 2 ? (
        <p className="text-sm text-slate-500">Needs at least 2 branches to use — add another branch on the Branches page first.</p>
      ) : (
        <>
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              requestMutation.mutate();
            }}
            className="flex flex-wrap items-end gap-3"
          >
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">From branch</span>
              <select value={form.fromBranchId} onChange={(e) => setForm({ ...form, fromBranchId: e.target.value, fromStorageLocationId: "" })} required className={inputClass}>
                <option value="">Select…</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">From location</span>
              <select value={form.fromStorageLocationId} onChange={(e) => setForm({ ...form, fromStorageLocationId: e.target.value })} required className={inputClass}>
                <option value="">Select…</option>
                {(fromLocationsQuery.data ?? []).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">To branch</span>
              <select value={form.toBranchId} onChange={(e) => setForm({ ...form, toBranchId: e.target.value, toStorageLocationId: "" })} required className={inputClass}>
                <option value="">Select…</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">To location</span>
              <select value={form.toStorageLocationId} onChange={(e) => setForm({ ...form, toStorageLocationId: e.target.value })} required className={inputClass}>
                <option value="">Select…</option>
                {(toLocationsQuery.data ?? []).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Item</span>
              <select value={form.itemId} onChange={(e) => setForm({ ...form, itemId: e.target.value })} required className={inputClass}>
                <option value="">Select…</option>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Quantity</span>
              <input value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} type="number" step="any" required className={`${inputClass} w-24`} />
            </label>
            <button type="submit" disabled={requestMutation.isPending} className={primaryButtonClass}>
              {requestMutation.isPending ? "Requesting…" : "Request transfer"}
            </button>
          </form>
          <ErrorNote error={requestMutation.error} />

          <table className="mt-4 w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-4">Requested</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(transfersQuery.data?.items ?? []).map((t) => (
                <Fragment key={t.id}>
                  <tr>
                    <td className="py-2 pr-4 text-slate-600">{new Date(t.createdAt).toLocaleString()}</td>
                    <td className="py-2 pr-4 text-slate-600">{t.status}</td>
                    <td className="py-2 text-right">
                      <button type="button" onClick={() => setExpandedId(expandedId === t.id ? null : t.id)} className="text-xs text-brand-purple hover:underline">
                        {expandedId === t.id ? "Hide" : "View"}
                      </button>
                    </td>
                  </tr>
                  {expandedId === t.id && detailQuery.data && (
                    <tr>
                      <td colSpan={3} className="bg-slate-50 p-3">
                        <ul className="mb-2 divide-y divide-slate-100 text-sm">
                          {detailQuery.data.items.map((item) => (
                            <li key={item.id} className="flex justify-between py-1">
                              <span>{itemName(item.itemId)}</span>
                              <span className="tabular-nums text-slate-600">
                                req {item.requestedQuantity} · dispatched {item.dispatchedQuantity ?? "—"} · received {item.receivedQuantity ?? "—"}
                              </span>
                            </li>
                          ))}
                        </ul>
                        {detailQuery.data.status === "requested" && (
                          <button type="button" onClick={() => dispatchMutation.mutate(detailQuery.data!)} disabled={dispatchMutation.isPending} className={secondaryButtonClass}>
                            Dispatch (full requested quantity)
                          </button>
                        )}
                        {detailQuery.data.status === "dispatched" && (
                          <button type="button" onClick={() => receiveMutation.mutate(detailQuery.data!)} disabled={receiveMutation.isPending} className={secondaryButtonClass}>
                            Receive (full dispatched quantity)
                          </button>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Card>
  );
}

/**
 * Production & advanced inventory (P3-13/16, P3-23/25, P4-12): recipes and
 * production batches for semi-finished items, supplier invoice 3-way
 * matching, the supplier accounts-payable ledger, and branch-to-branch
 * stock transfers. Backend-only since those tasks shipped; this is the
 * first real UI for any of it.
 *
 * Central (cross-branch) purchase orders got their own page
 * (CentralPurchasingPage.tsx) in a later pass; batch/expiry (FEFO) tracking
 * lives on StockPage.tsx, since it's fundamentally a stock-on-hand concern
 * — both real backend features this comment used to list as not-yet-built.
 */
export function ProductionPage(): ReactElement {
  const session = useAuthStore((state) => state.session);
  const token = session?.accessToken ?? null;

  const branchesQuery = useQuery({ queryKey: ["branches"], queryFn: () => apiRequest<Branch[]>("/branches", { token }), enabled: token !== null });
  const itemsQuery = useQuery({ queryKey: ["inventory-items"], queryFn: () => apiRequest<InventoryItem[]>("/inventory-items", { token }), enabled: token !== null });
  const unitsQuery = useQuery({ queryKey: ["units"], queryFn: () => apiRequest<Unit[]>("/units", { token }), enabled: token !== null });
  const suppliersQuery = useQuery({ queryKey: ["suppliers"], queryFn: () => apiRequest<Supplier[]>("/suppliers", { token }), enabled: token !== null });
  const branches = branchesQuery.data ?? [];
  const items = itemsQuery.data ?? [];

  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);
  const branchId = selectedBranchId ?? branches[0]?.id ?? "";
  const locationsQuery = useQuery({
    queryKey: ["storage-locations", branchId],
    queryFn: () => apiRequest<StorageLocation[]>(`/storage-locations?branchId=${branchId}`, { token }),
    enabled: token !== null && branchId !== "",
  });

  return (
    <AppShell title="Inventory">
      <InventorySubNav />
      {branches.length > 1 && (
        <div className="mb-4">
          <select value={branchId} onChange={(e) => setSelectedBranchId(e.target.value)} className={inputClass}>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="flex flex-col gap-6">
        <RecipesSection token={token} items={items} units={unitsQuery.data ?? []} />
        <ProductionBatchesSection token={token} items={items} locations={locationsQuery.data ?? []} />
        <SupplierInvoicesSection token={token} items={items} />
        <SupplierLedgerSection token={token} suppliers={suppliersQuery.data ?? []} branchId={branchId} />
        <BranchTransfersSection token={token} branches={branches} items={items} />
      </div>
    </AppShell>
  );
}
