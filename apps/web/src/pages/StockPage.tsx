import { useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AuditTrailEntry,
  Branch,
  ExpiringBatch,
  FefoSuggestion,
  ForecastedReorderSuggestion,
  InventoryBatch,
  InventoryItem,
  ItemParLevel,
  LowStockItem,
  MovementType,
  ReorderSuggestion,
  StockMovement,
  StockOnHandReport,
  StockValuationReport,
  StorageLocation,
  Unit,
} from "@mezbaan/contracts";
import { apiRequest, ApiError } from "../lib/api-client.js";
import { reportsApiRequest } from "../lib/reports-api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { formatMoney } from "../lib/format-money.js";
import { AppShell } from "../components/AppShell.js";
import { Card } from "../components/Card.js";
import { StatCard } from "../components/StatCard.js";
import { InventorySubNav } from "../components/InventorySubNav.js";
import { BuildingCountIcon, CheckCircleIcon, PauseCircleIcon } from "../components/icons.js";

const inputClass = "rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple";
const primaryButtonClass = "rounded-lg bg-brand-purple px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-purple-dark disabled:opacity-50";

const MOVEMENT_TYPES: MovementType[] = ["purchase", "return", "wastage", "adjustment", "count", "production"];

function ErrorNote({ error }: { error: unknown }): ReactElement | null {
  if (!error) return null;
  return <p className="mt-3 text-sm text-brand-red">{error instanceof ApiError ? error.message : "Something went wrong."}</p>;
}

/**
 * Stock levels, movements and alerts (P3-10/P3-11/P3-29/P4-14/P4-15):
 * live stock-on-hand and valuation, low-stock/reorder alerts, par-level
 * management, a manual stock-movement/transfer entry form, and the
 * per-item audit trail — all already built backend-only until now.
 *
 * P4-11: batch/expiry tracking and FEFO suggestions — the one documented UI
 * gap ProductionPage.tsx's own comment left open, now closed here since it's
 * fundamentally a stock-on-hand concern, not a production one. Receiving a
 * batch itself still happens through PurchasingPage's goods-received form
 * (which now asks for the expiry date a tracked item needs); this is read +
 * suggest only, same "never mutates" shape as everything else on this page.
 */
export function StockPage(): ReactElement {
  const session = useAuthStore((state) => state.session);
  const token = session?.accessToken ?? null;
  const queryClient = useQueryClient();

  const branchesQuery = useQuery({ queryKey: ["branches"], queryFn: () => apiRequest<Branch[]>("/branches", { token }), enabled: token !== null });
  const branches = branchesQuery.data ?? [];
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);
  const branchId = selectedBranchId ?? branches[0]?.id ?? "";

  const locationsQuery = useQuery({
    queryKey: ["storage-locations", branchId],
    queryFn: () => apiRequest<StorageLocation[]>(`/storage-locations?branchId=${branchId}`, { token }),
    enabled: token !== null && branchId !== "",
  });
  const locations = locationsQuery.data ?? [];

  const itemsQuery = useQuery({ queryKey: ["inventory-items"], queryFn: () => apiRequest<InventoryItem[]>("/inventory-items", { token }), enabled: token !== null });
  const items = itemsQuery.data ?? [];
  const unitsQuery = useQuery({ queryKey: ["units"], queryFn: () => apiRequest<Unit[]>("/units", { token }), enabled: token !== null });
  const units = unitsQuery.data ?? [];

  const itemName = (id: string): string => items.find((i) => i.id === id)?.name ?? id.slice(0, 8);
  const locationName = (id: string): string => locations.find((l) => l.id === id)?.name ?? id.slice(0, 8);
  const unitAbbr = (itemId: string): string => {
    const item = items.find((i) => i.id === itemId);
    return item ? (units.find((u) => u.id === item.baseUnitId)?.abbreviation ?? "") : "";
  };

  const stockOnHandQuery = useQuery({
    queryKey: ["reports", "stock-on-hand", branchId],
    queryFn: () => reportsApiRequest<StockOnHandReport>(`/reports/inventory/stock-on-hand?branchId=${branchId}`, token),
    enabled: token !== null && branchId !== "",
  });
  const valuationQuery = useQuery({
    queryKey: ["reports", "stock-valuation", branchId],
    queryFn: () => reportsApiRequest<StockValuationReport>(`/reports/inventory/stock-valuation?branchId=${branchId}`, token),
    enabled: token !== null && branchId !== "",
  });
  const lowStockQuery = useQuery({
    queryKey: ["low-stock-items", branchId],
    queryFn: () => apiRequest<LowStockItem[]>(`/low-stock-items?branchId=${branchId}`, { token }),
    enabled: token !== null && branchId !== "",
  });
  const reorderQuery = useQuery({
    queryKey: ["reorder-suggestions", branchId],
    queryFn: () => apiRequest<ReorderSuggestion[]>(`/reorder-suggestions?branchId=${branchId}`, { token }),
    enabled: token !== null && branchId !== "",
  });
  const forecastedQuery = useQuery({
    queryKey: ["forecasted-reorder-suggestions", branchId],
    queryFn: () => apiRequest<ForecastedReorderSuggestion[]>(`/forecasted-reorder-suggestions?branchId=${branchId}`, { token }),
    enabled: token !== null && branchId !== "",
  });
  const parLevelsQuery = useQuery({ queryKey: ["item-par-levels"], queryFn: () => apiRequest<ItemParLevel[]>("/item-par-levels", { token }), enabled: token !== null });

  // --- Batch/expiry tracking and FEFO (P4-11) ---
  const [expiringWithinDays, setExpiringWithinDays] = useState("7");
  const expiringBatchesQuery = useQuery({
    queryKey: ["expiring-batches", branchId, expiringWithinDays],
    queryFn: () => apiRequest<ExpiringBatch[]>(`/expiring-batches?branchId=${branchId}&withinDays=${expiringWithinDays || 7}`, { token }),
    enabled: token !== null && branchId !== "",
  });

  const [batchFilter, setBatchFilter] = useState({ storageLocationId: "", itemId: "" });
  const batchesQuery = useQuery({
    queryKey: ["inventory-batches", batchFilter],
    queryFn: () =>
      apiRequest<InventoryBatch[]>(
        `/inventory-batches?${new URLSearchParams({ ...(batchFilter.storageLocationId ? { storageLocationId: batchFilter.storageLocationId } : {}), ...(batchFilter.itemId ? { itemId: batchFilter.itemId } : {}) }).toString()}`,
        { token },
      ),
    enabled: token !== null && batchFilter.storageLocationId !== "",
  });

  const [fefoForm, setFefoForm] = useState({ storageLocationId: "", itemId: "", quantityNeeded: "" });
  const [fefoResult, setFefoResult] = useState<FefoSuggestion | null>(null);
  const fefoMutation = useMutation({
    mutationFn: () =>
      apiRequest<FefoSuggestion>(
        `/inventory-batches/fefo-suggestion?${new URLSearchParams({ storageLocationId: fefoForm.storageLocationId, itemId: fefoForm.itemId, quantityNeeded: fefoForm.quantityNeeded }).toString()}`,
        { token },
      ),
    onSuccess: (result) => setFefoResult(result),
  });

  // --- Record a stock movement ---
  const [movementForm, setMovementForm] = useState({ storageLocationId: "", itemId: "", movementType: "adjustment" as MovementType, quantityDelta: "", unitCostMinor: "", note: "" });
  const recordMovementMutation = useMutation({
    mutationFn: () =>
      apiRequest<StockMovement>("/stock-ledger", {
        method: "POST",
        body: {
          storageLocationId: movementForm.storageLocationId,
          itemId: movementForm.itemId,
          movementType: movementForm.movementType,
          quantityDelta: Number(movementForm.quantityDelta),
          ...(movementForm.unitCostMinor ? { unitCostMinor: movementForm.unitCostMinor, currency: "PKR" } : {}),
          note: movementForm.note || undefined,
        },
        token,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["reports", "stock-on-hand", branchId] });
      void queryClient.invalidateQueries({ queryKey: ["reports", "stock-valuation", branchId] });
      void queryClient.invalidateQueries({ queryKey: ["low-stock-items", branchId] });
      setMovementForm({ storageLocationId: "", itemId: "", movementType: "adjustment", quantityDelta: "", unitCostMinor: "", note: "" });
    },
  });

  // --- Transfer between locations ---
  const [transferForm, setTransferForm] = useState({ itemId: "", fromStorageLocationId: "", toStorageLocationId: "", quantity: "", note: "" });
  const transferMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ outbound: StockMovement; inbound: StockMovement }>("/stock-ledger/transfer", {
        method: "POST",
        body: { ...transferForm, quantity: Number(transferForm.quantity), note: transferForm.note || undefined },
        token,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["reports", "stock-on-hand", branchId] });
      setTransferForm({ itemId: "", fromStorageLocationId: "", toStorageLocationId: "", quantity: "", note: "" });
    },
  });

  // --- Par levels ---
  const [parForm, setParForm] = useState({ storageLocationId: "", itemId: "", minQuantity: "", parQuantity: "" });
  const setParLevelMutation = useMutation({
    mutationFn: () =>
      apiRequest<ItemParLevel>("/item-par-levels", {
        method: "POST",
        body: { storageLocationId: parForm.storageLocationId, itemId: parForm.itemId, minQuantity: Number(parForm.minQuantity), parQuantity: Number(parForm.parQuantity) },
        token,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["item-par-levels"] });
      void queryClient.invalidateQueries({ queryKey: ["low-stock-items", branchId] });
      setParForm({ storageLocationId: "", itemId: "", minQuantity: "", parQuantity: "" });
    },
  });

  // --- Audit trail ---
  const [auditSelection, setAuditSelection] = useState<{ storageLocationId: string; itemId: string } | null>(null);
  const auditTrailQuery = useQuery({
    queryKey: ["audit-trail", auditSelection],
    queryFn: () => apiRequest<AuditTrailEntry[]>(`/stock-ledger/audit-trail?storageLocationId=${auditSelection!.storageLocationId}&itemId=${auditSelection!.itemId}`, { token }),
    enabled: token !== null && auditSelection !== null,
  });

  const currency = valuationQuery.data?.currency ?? "PKR";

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

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard
          label="Total stock value"
          value={valuationQuery.isSuccess ? formatMoney(valuationQuery.data.totalValueMinor, currency) : "—"}
          icon={<BuildingCountIcon className="h-5 w-5" />}
          tone="purple"
        />
        <StatCard label="Low stock items" value={lowStockQuery.isSuccess ? lowStockQuery.data.length : "—"} icon={<PauseCircleIcon className="h-5 w-5" />} tone="amber" />
        <StatCard label="Stock-on-hand lines" value={stockOnHandQuery.isSuccess ? stockOnHandQuery.data.entries.length : "—"} icon={<CheckCircleIcon className="h-5 w-5" />} tone="teal" />
      </div>

      <div className="flex flex-col gap-6">
        <Card title="Stock on hand">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <th className="py-2 pr-4">Item</th>
                  <th className="py-2 pr-4">Location</th>
                  <th className="py-2 pr-4">Quantity</th>
                  <th className="py-2 pr-4">Avg. cost</th>
                  <th className="py-2 pr-4">Value</th>
                  <th className="py-2"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(stockOnHandQuery.data?.entries ?? []).map((entry) => (
                  <tr key={`${entry.storageLocationId}-${entry.itemId}`}>
                    <td className="py-2 pr-4 font-medium text-slate-900">{itemName(entry.itemId)}</td>
                    <td className="py-2 pr-4 text-slate-600">{locationName(entry.storageLocationId)}</td>
                    <td className="py-2 pr-4 tabular-nums text-slate-600">
                      {entry.quantity} {unitAbbr(entry.itemId)}
                    </td>
                    <td className="py-2 pr-4 tabular-nums text-slate-600">{entry.averageCostMinor ? formatMoney(entry.averageCostMinor, entry.currency ?? currency) : "—"}</td>
                    <td className="py-2 pr-4 tabular-nums text-slate-600">{entry.valueMinor ? formatMoney(entry.valueMinor, entry.currency ?? currency) : "—"}</td>
                    <td className="py-2 text-right">
                      <button type="button" onClick={() => setAuditSelection({ storageLocationId: entry.storageLocationId, itemId: entry.itemId })} className="text-xs text-brand-purple hover:underline">
                        View history
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {stockOnHandQuery.isSuccess && stockOnHandQuery.data.entries.length === 0 && (
              <p className="py-4 text-sm text-slate-500">No stock recorded yet for this branch — record a movement below (e.g. a purchase) to get started.</p>
            )}
          </div>
        </Card>

        {auditSelection && (
          <Card title={`History — ${itemName(auditSelection.itemId)} @ ${locationName(auditSelection.storageLocationId)}`} action={<button type="button" onClick={() => setAuditSelection(null)} className="text-xs text-slate-500 hover:underline">Close</button>}>
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <th className="py-2 pr-4">When</th>
                  <th className="py-2 pr-4">Type</th>
                  <th className="py-2 pr-4">Change</th>
                  <th className="py-2 pr-4">Balance after</th>
                  <th className="py-2 pr-4">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(auditTrailQuery.data ?? []).map((entry) => (
                  <tr key={entry.id}>
                    <td className="py-2 pr-4 text-slate-600">{new Date(entry.createdAt).toLocaleString()}</td>
                    <td className="py-2 pr-4 text-slate-600">{entry.movementType}</td>
                    <td className={`py-2 pr-4 tabular-nums font-medium ${entry.quantityDelta >= 0 ? "text-brand-green" : "text-brand-red"}`}>
                      {entry.quantityDelta >= 0 ? "+" : ""}
                      {entry.quantityDelta}
                    </td>
                    <td className="py-2 pr-4 tabular-nums text-slate-600">{entry.balanceAfter}</td>
                    <td className="py-2 pr-4 text-slate-500">{entry.note ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {auditTrailQuery.isSuccess && auditTrailQuery.data.length === 0 && <p className="py-4 text-sm text-slate-500">No movements recorded yet for this item at this location.</p>}
          </Card>
        )}

        <Card title="Record a stock movement">
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              recordMovementMutation.mutate();
            }}
            className="flex flex-wrap items-end gap-3"
          >
            <label className="space-y-1">
              <span className="block text-sm font-medium text-slate-700">Location</span>
              <select value={movementForm.storageLocationId} onChange={(e) => setMovementForm({ ...movementForm, storageLocationId: e.target.value })} required className={inputClass}>
                <option value="">Select…</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium text-slate-700">Item</span>
              <select value={movementForm.itemId} onChange={(e) => setMovementForm({ ...movementForm, itemId: e.target.value })} required className={inputClass}>
                <option value="">Select…</option>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium text-slate-700">Type</span>
              <select value={movementForm.movementType} onChange={(e) => setMovementForm({ ...movementForm, movementType: e.target.value as MovementType })} className={inputClass}>
                {MOVEMENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium text-slate-700">Quantity (+/-)</span>
              <input
                value={movementForm.quantityDelta}
                onChange={(e) => setMovementForm({ ...movementForm, quantityDelta: e.target.value })}
                type="number"
                step="any"
                placeholder="e.g. 20 or -5"
                required
                className={`${inputClass} w-32`}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium text-slate-700">Unit cost (PKR, optional)</span>
              <input
                value={movementForm.unitCostMinor}
                onChange={(e) => setMovementForm({ ...movementForm, unitCostMinor: e.target.value })}
                type="number"
                placeholder="minor units"
                className={`${inputClass} w-32`}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium text-slate-700">Note</span>
              <input value={movementForm.note} onChange={(e) => setMovementForm({ ...movementForm, note: e.target.value })} className={inputClass} />
            </label>
            <button type="submit" disabled={recordMovementMutation.isPending} className={primaryButtonClass}>
              {recordMovementMutation.isPending ? "Recording…" : "Record movement"}
            </button>
          </form>
          <ErrorNote error={recordMovementMutation.error} />
        </Card>

        <Card title="Transfer between locations">
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              transferMutation.mutate();
            }}
            className="flex flex-wrap items-end gap-3"
          >
            <label className="space-y-1">
              <span className="block text-sm font-medium text-slate-700">Item</span>
              <select value={transferForm.itemId} onChange={(e) => setTransferForm({ ...transferForm, itemId: e.target.value })} required className={inputClass}>
                <option value="">Select…</option>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium text-slate-700">From</span>
              <select value={transferForm.fromStorageLocationId} onChange={(e) => setTransferForm({ ...transferForm, fromStorageLocationId: e.target.value })} required className={inputClass}>
                <option value="">Select…</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium text-slate-700">To</span>
              <select value={transferForm.toStorageLocationId} onChange={(e) => setTransferForm({ ...transferForm, toStorageLocationId: e.target.value })} required className={inputClass}>
                <option value="">Select…</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium text-slate-700">Quantity</span>
              <input value={transferForm.quantity} onChange={(e) => setTransferForm({ ...transferForm, quantity: e.target.value })} type="number" step="any" required className={`${inputClass} w-32`} />
            </label>
            <button type="submit" disabled={transferMutation.isPending} className={primaryButtonClass}>
              {transferMutation.isPending ? "Transferring…" : "Transfer"}
            </button>
          </form>
          <ErrorNote error={transferMutation.error} />
        </Card>

        <Card title="Low stock alerts">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-4">Item</th>
                <th className="py-2 pr-4">Location</th>
                <th className="py-2 pr-4">On hand</th>
                <th className="py-2 pr-4">Min</th>
                <th className="py-2 pr-4">Par</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(lowStockQuery.data ?? []).map((row) => (
                <tr key={`${row.storageLocationId}-${row.itemId}`}>
                  <td className="py-2 pr-4 font-medium text-slate-900">{itemName(row.itemId)}</td>
                  <td className="py-2 pr-4 text-slate-600">{locationName(row.storageLocationId)}</td>
                  <td className="py-2 pr-4 tabular-nums text-brand-red">{row.quantity}</td>
                  <td className="py-2 pr-4 tabular-nums text-slate-600">{row.minQuantity}</td>
                  <td className="py-2 pr-4 tabular-nums text-slate-600">{row.parQuantity}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {lowStockQuery.isSuccess && lowStockQuery.data.length === 0 && <p className="py-4 text-sm text-slate-500">Nothing is below its par level right now.</p>}
        </Card>

        <Card title="Reorder suggestions">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-4">Item</th>
                <th className="py-2 pr-4">Location</th>
                <th className="py-2 pr-4">Suggested order qty</th>
                <th className="py-2 pr-4">Avg. daily usage</th>
                <th className="py-2 pr-4">Days remaining</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(reorderQuery.data ?? []).map((row) => (
                <tr key={`${row.storageLocationId}-${row.itemId}`}>
                  <td className="py-2 pr-4 font-medium text-slate-900">{itemName(row.itemId)}</td>
                  <td className="py-2 pr-4 text-slate-600">{locationName(row.storageLocationId)}</td>
                  <td className="py-2 pr-4 tabular-nums text-slate-600">{row.suggestedOrderQuantity}</td>
                  <td className="py-2 pr-4 tabular-nums text-slate-600">{row.averageDailyUsage.toFixed(1)}</td>
                  <td className="py-2 pr-4 tabular-nums text-slate-600">{row.daysOfStockRemaining?.toFixed(1) ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {reorderQuery.isSuccess && reorderQuery.data.length === 0 && <p className="py-4 text-sm text-slate-500">Nothing needs reordering right now.</p>}

          {(forecastedQuery.data?.length ?? 0) > 0 && (
            <>
              <p className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-slate-500">Forecasted shortfalls (not low yet, but trending there)</p>
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                    <th className="py-2 pr-4">Item</th>
                    <th className="py-2 pr-4">Location</th>
                    <th className="py-2 pr-4">Trend</th>
                    <th className="py-2 pr-4">Days until shortfall</th>
                    <th className="py-2 pr-4">Suggested order qty</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {forecastedQuery.data!.map((row) => (
                    <tr key={`${row.storageLocationId}-${row.itemId}`}>
                      <td className="py-2 pr-4 font-medium text-slate-900">{itemName(row.itemId)}</td>
                      <td className="py-2 pr-4 text-slate-600">{locationName(row.storageLocationId)}</td>
                      <td className="py-2 pr-4 text-slate-600">{row.trendDirection}</td>
                      <td className="py-2 pr-4 tabular-nums text-slate-600">{row.daysUntilShortfall?.toFixed(1) ?? "—"}</td>
                      <td className="py-2 pr-4 tabular-nums text-slate-600">{row.suggestedOrderQuantity}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </Card>

        <Card title="Par levels">
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              setParLevelMutation.mutate();
            }}
            className="flex flex-wrap items-end gap-3"
          >
            <label className="space-y-1">
              <span className="block text-sm font-medium text-slate-700">Location</span>
              <select value={parForm.storageLocationId} onChange={(e) => setParForm({ ...parForm, storageLocationId: e.target.value })} required className={inputClass}>
                <option value="">Select…</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium text-slate-700">Item</span>
              <select value={parForm.itemId} onChange={(e) => setParForm({ ...parForm, itemId: e.target.value })} required className={inputClass}>
                <option value="">Select…</option>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium text-slate-700">Min quantity</span>
              <input value={parForm.minQuantity} onChange={(e) => setParForm({ ...parForm, minQuantity: e.target.value })} type="number" step="any" required className={`${inputClass} w-28`} />
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium text-slate-700">Par quantity</span>
              <input value={parForm.parQuantity} onChange={(e) => setParForm({ ...parForm, parQuantity: e.target.value })} type="number" step="any" required className={`${inputClass} w-28`} />
            </label>
            <button type="submit" disabled={setParLevelMutation.isPending} className={primaryButtonClass}>
              {setParLevelMutation.isPending ? "Saving…" : "Set par level"}
            </button>
          </form>
          <ErrorNote error={setParLevelMutation.error} />

          <table className="mt-4 w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-4">Item</th>
                <th className="py-2 pr-4">Location</th>
                <th className="py-2 pr-4">Min</th>
                <th className="py-2 pr-4">Par</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(parLevelsQuery.data ?? []).map((row) => (
                <tr key={row.id}>
                  <td className="py-2 pr-4 font-medium text-slate-900">{itemName(row.itemId)}</td>
                  <td className="py-2 pr-4 text-slate-600">{locationName(row.storageLocationId)}</td>
                  <td className="py-2 pr-4 tabular-nums text-slate-600">{row.minQuantity}</td>
                  <td className="py-2 pr-4 tabular-nums text-slate-600">{row.parQuantity}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {parLevelsQuery.isSuccess && parLevelsQuery.data.length === 0 && <p className="py-4 text-sm text-slate-500">No par levels configured yet — set one above to start getting reorder suggestions.</p>}
        </Card>

        <Card title="Expiring batches">
          <div className="mb-3 flex flex-wrap items-end gap-3">
            <label className="space-y-1">
              <span className="block text-sm font-medium text-slate-700">Within days</span>
              <input value={expiringWithinDays} onChange={(e) => setExpiringWithinDays(e.target.value)} type="number" min="0" className={`${inputClass} w-24`} />
            </label>
          </div>
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-4">Item</th>
                <th className="py-2 pr-4">Location</th>
                <th className="py-2 pr-4">Batch #</th>
                <th className="py-2 pr-4">Expiry date</th>
                <th className="py-2 pr-4">Days left</th>
                <th className="py-2 pr-4">Remaining qty</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(expiringBatchesQuery.data ?? []).map((batch) => (
                <tr key={batch.id}>
                  <td className="py-2 pr-4 font-medium text-slate-900">{itemName(batch.itemId)}</td>
                  <td className="py-2 pr-4 text-slate-600">{locationName(batch.storageLocationId)}</td>
                  <td className="py-2 pr-4 text-slate-600">{batch.batchNumber ?? "—"}</td>
                  <td className="py-2 pr-4 text-slate-600">{batch.expiryDate ?? "—"}</td>
                  <td className={`py-2 pr-4 tabular-nums font-medium ${batch.daysUntilExpiry <= 1 ? "text-brand-red" : "text-brand-amber"}`}>{batch.daysUntilExpiry}</td>
                  <td className="py-2 pr-4 tabular-nums text-slate-600">{batch.remainingQuantity}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {expiringBatchesQuery.isSuccess && expiringBatchesQuery.data.length === 0 && (
            <p className="py-4 text-sm text-slate-500">Nothing tracked for expiry is expiring within that window.</p>
          )}
        </Card>

        <Card title="Batches (by location)">
          <div className="mb-3 flex flex-wrap items-end gap-3">
            <label className="space-y-1">
              <span className="block text-sm font-medium text-slate-700">Location</span>
              <select value={batchFilter.storageLocationId} onChange={(e) => setBatchFilter({ ...batchFilter, storageLocationId: e.target.value })} className={inputClass}>
                <option value="">Select…</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium text-slate-700">Item (optional)</span>
              <select value={batchFilter.itemId} onChange={(e) => setBatchFilter({ ...batchFilter, itemId: e.target.value })} className={inputClass}>
                <option value="">All items</option>
                {items
                  .filter((i) => i.tracksExpiry)
                  .map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-4">Item</th>
                <th className="py-2 pr-4">Batch #</th>
                <th className="py-2 pr-4">Expiry date</th>
                <th className="py-2 pr-4">Received</th>
                <th className="py-2 pr-4">Remaining</th>
                <th className="py-2 pr-4">Unit cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(batchesQuery.data ?? []).map((batch) => (
                <tr key={batch.id}>
                  <td className="py-2 pr-4 font-medium text-slate-900">{itemName(batch.itemId)}</td>
                  <td className="py-2 pr-4 text-slate-600">{batch.batchNumber ?? "—"}</td>
                  <td className="py-2 pr-4 text-slate-600">{batch.expiryDate ?? "—"}</td>
                  <td className="py-2 pr-4 tabular-nums text-slate-600">{batch.receivedQuantity}</td>
                  <td className="py-2 pr-4 tabular-nums text-slate-600">{batch.remainingQuantity}</td>
                  <td className="py-2 pr-4 tabular-nums text-slate-600">{batch.unitCostMinor ? formatMoney(batch.unitCostMinor, batch.currency ?? currency) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {batchFilter.storageLocationId === "" && <p className="py-4 text-sm text-slate-500">Pick a location above to see its tracked batches.</p>}
          {batchFilter.storageLocationId !== "" && batchesQuery.isSuccess && batchesQuery.data.length === 0 && (
            <p className="py-4 text-sm text-slate-500">No tracked batches on hand at this location.</p>
          )}

          <div className="mt-6 border-t border-slate-100 pt-4">
            <p className="mb-2 text-sm font-semibold text-slate-700">FEFO consumption suggestion</p>
            <p className="mb-3 text-xs text-slate-500">Which batches a consumption of this quantity would draw from, earliest expiry first — informational only, it never moves any stock itself.</p>
            <form
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                setFefoResult(null);
                fefoMutation.mutate();
              }}
              className="flex flex-wrap items-end gap-3"
            >
              <label className="space-y-1">
                <span className="block text-sm font-medium text-slate-700">Location</span>
                <select value={fefoForm.storageLocationId} onChange={(e) => setFefoForm({ ...fefoForm, storageLocationId: e.target.value })} required className={inputClass}>
                  <option value="">Select…</option>
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="block text-sm font-medium text-slate-700">Item</span>
                <select value={fefoForm.itemId} onChange={(e) => setFefoForm({ ...fefoForm, itemId: e.target.value })} required className={inputClass}>
                  <option value="">Select…</option>
                  {items
                    .filter((i) => i.tracksExpiry)
                    .map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name}
                      </option>
                    ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="block text-sm font-medium text-slate-700">Quantity needed</span>
                <input value={fefoForm.quantityNeeded} onChange={(e) => setFefoForm({ ...fefoForm, quantityNeeded: e.target.value })} type="number" step="any" required className={`${inputClass} w-28`} />
              </label>
              <button type="submit" disabled={fefoMutation.isPending} className={primaryButtonClass}>
                {fefoMutation.isPending ? "Checking…" : "Suggest"}
              </button>
            </form>
            <ErrorNote error={fefoMutation.error} />

            {fefoResult && (
              <div className="mt-4">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                      <th className="py-2 pr-4">Batch #</th>
                      <th className="py-2 pr-4">Expiry date</th>
                      <th className="py-2 pr-4">Quantity to take</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {fefoResult.allocations.map((a) => (
                      <tr key={a.batchId}>
                        <td className="py-2 pr-4 text-slate-600">{a.batchNumber ?? "—"}</td>
                        <td className="py-2 pr-4 text-slate-600">{a.expiryDate ?? "—"}</td>
                        <td className="py-2 pr-4 tabular-nums text-slate-600">{a.quantity}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {fefoResult.allocations.length === 0 && <p className="py-2 text-sm text-slate-500">No tracked batches on hand to draw from.</p>}
                {fefoResult.shortfall > 0 && (
                  <p className="mt-2 text-sm text-brand-amber">Tracked batches only cover {fefoResult.quantityNeeded - fefoResult.shortfall} of {fefoResult.quantityNeeded} — {fefoResult.shortfall} short.</p>
                )}
              </div>
            )}
          </div>
        </Card>
      </div>
    </AppShell>
  );
}
