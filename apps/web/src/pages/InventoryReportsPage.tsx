import { useMemo, useState, type ReactElement } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Branch, FoodCostVarianceReport, PurchaseReport, StockMovementReport, Supplier, SupplierActivityReport, WastageReport } from "@mezbaan/contracts";
import { apiRequest } from "../lib/api-client.js";
import { reportsApiRequest } from "../lib/reports-api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { formatMoney } from "../lib/format-money.js";
import { AppShell } from "../components/AppShell.js";
import { Card } from "../components/Card.js";
import { StatCard } from "../components/StatCard.js";
import { InventorySubNav } from "../components/InventorySubNav.js";
import { BoxIcon, ClipboardListIcon, ReceiptIcon, TruckIcon } from "../components/icons.js";

const inputClass = "rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple";

type RangePreset = "7d" | "30d" | "90d";
const RANGE_LABELS: Record<RangePreset, string> = { "7d": "Last 7 days", "30d": "Last 30 days", "90d": "Last 90 days" };
const RANGE_DAYS: Record<RangePreset, number> = { "7d": 6, "30d": 29, "90d": 89 };

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function businessDateRange(preset: RangePreset): { from: string; to: string } {
  const to = new Date();
  const from = new Date(to);
  from.setDate(from.getDate() - RANGE_DAYS[preset]);
  return { from: isoDate(from), to: isoDate(to) };
}

/**
 * Inventory analytics (P3-31/P3-32/P3-33): stock movement, food-cost
 * variance, wastage, purchase and supplier-activity reports — all already
 * built in `api-reports`, with only stock valuation (StockPage.tsx) ever
 * surfaced in the admin UI until now. Read-only, same as every other report
 * screen (DashboardPage.tsx's own convention) — this never writes anything.
 */
export function InventoryReportsPage(): ReactElement {
  const session = useAuthStore((state) => state.session);
  const token = session?.accessToken ?? null;

  const [range, setRange] = useState<RangePreset>("30d");
  const { from, to } = useMemo(() => businessDateRange(range), [range]);

  const branchesQuery = useQuery({ queryKey: ["branches"], queryFn: () => apiRequest<Branch[]>("/branches", { token }), enabled: token !== null });
  const branches = branchesQuery.data ?? [];
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);
  const branchId = selectedBranchId ?? branches[0]?.id ?? "";

  const suppliersQuery = useQuery({ queryKey: ["suppliers"], queryFn: () => apiRequest<Supplier[]>("/suppliers", { token }), enabled: token !== null });
  const suppliers = suppliersQuery.data ?? [];
  const [selectedSupplierId, setSelectedSupplierId] = useState<string | null>(null);
  const supplierId = selectedSupplierId ?? suppliers[0]?.id ?? "";

  const movementQuery = useQuery({
    queryKey: ["reports", "stock-movement", branchId, from, to],
    queryFn: () => reportsApiRequest<StockMovementReport>(`/reports/inventory/stock-movement?branchId=${branchId}&fromBusinessDate=${from}&toBusinessDate=${to}`, token),
    enabled: token !== null && branchId !== "",
  });
  const varianceQuery = useQuery({
    queryKey: ["reports", "food-cost-variance", branchId, from, to],
    queryFn: () => reportsApiRequest<FoodCostVarianceReport>(`/reports/inventory/food-cost-variance?branchId=${branchId}&fromBusinessDate=${from}&toBusinessDate=${to}`, token),
    enabled: token !== null && branchId !== "",
  });
  const wastageQuery = useQuery({
    queryKey: ["reports", "wastage", branchId, from, to],
    queryFn: () => reportsApiRequest<WastageReport>(`/reports/inventory/wastage?branchId=${branchId}&fromBusinessDate=${from}&toBusinessDate=${to}`, token),
    enabled: token !== null && branchId !== "",
  });
  const purchaseQuery = useQuery({
    queryKey: ["reports", "purchases", branchId, from, to],
    queryFn: () => reportsApiRequest<PurchaseReport>(`/reports/inventory/purchases?branchId=${branchId}&fromBusinessDate=${from}&toBusinessDate=${to}`, token),
    enabled: token !== null && branchId !== "",
  });
  const supplierActivityQuery = useQuery({
    queryKey: ["reports", "supplier-activity", supplierId, from, to],
    queryFn: () => reportsApiRequest<SupplierActivityReport>(`/reports/inventory/supplier-activity?supplierId=${supplierId}&fromBusinessDate=${from}&toBusinessDate=${to}`, token),
    enabled: token !== null && supplierId !== "",
  });

  const supplierName = (id: string): string => suppliers.find((s) => s.id === id)?.name ?? id.slice(0, 8);
  const currency = varianceQuery.data?.currency ?? wastageQuery.data?.currency ?? purchaseQuery.data?.currency ?? "PKR";

  return (
    <AppShell title="Inventory">
      <InventorySubNav />

      <div className="mb-6 flex flex-wrap items-center gap-3">
        {branches.length > 1 && (
          <select value={branchId} onChange={(e) => setSelectedBranchId(e.target.value)} className={inputClass}>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}
        <div className="flex gap-1 rounded-lg border border-slate-200 p-1">
          {(Object.keys(RANGE_LABELS) as RangePreset[]).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setRange(preset)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${range === preset ? "bg-brand-purple text-white" : "text-slate-600 hover:bg-slate-100"}`}
            >
              {RANGE_LABELS[preset]}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-6">
        <Card title="Food cost: theoretical vs. actual">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Theoretical cost" value={varianceQuery.isSuccess ? formatMoney(varianceQuery.data.theoreticalCostMinor, currency) : "—"} icon={<ClipboardListIcon className="h-5 w-5" />} tone="blue" />
            <StatCard label="Actual cost" value={varianceQuery.isSuccess ? formatMoney(varianceQuery.data.actualCostMinor, currency) : "—"} icon={<ReceiptIcon className="h-5 w-5" />} tone="teal" />
            <StatCard label="of which wastage" value={varianceQuery.isSuccess ? formatMoney(varianceQuery.data.actualWastageCostMinor, currency) : "—"} icon={<BoxIcon className="h-5 w-5" />} tone="amber" />
            <StatCard
              label="Variance"
              value={varianceQuery.isSuccess ? formatMoney(varianceQuery.data.varianceMinor, currency) : "—"}
              icon={<ClipboardListIcon className="h-5 w-5" />}
              tone={varianceQuery.isSuccess && BigInt(varianceQuery.data.varianceMinor) > 0n ? "red" : "green"}
            />
          </div>
          <p className="mt-3 text-xs text-slate-500">Variance is actual minus theoretical — positive means more was actually consumed than the recipes alone predict.</p>
        </Card>

        <Card title="Stock movement">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-4">Movement type</th>
                <th className="py-2 pr-4">Count</th>
                <th className="py-2 pr-4">Net quantity change</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(movementQuery.data?.byMovementType ?? []).map((row) => (
                <tr key={row.movementType}>
                  <td className="py-2 pr-4 font-medium capitalize text-slate-900">{row.movementType}</td>
                  <td className="py-2 pr-4 tabular-nums text-slate-600">{row.count}</td>
                  <td className={`py-2 pr-4 tabular-nums font-medium ${row.totalQuantityDelta >= 0 ? "text-brand-green" : "text-brand-red"}`}>
                    {row.totalQuantityDelta >= 0 ? "+" : ""}
                    {row.totalQuantityDelta}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {movementQuery.isSuccess && movementQuery.data.byMovementType.length === 0 && <p className="py-4 text-sm text-slate-500">No stock movements in this range.</p>}
        </Card>

        <Card title="Wastage">
          <StatCard label="Total wastage cost" value={wastageQuery.isSuccess ? formatMoney(wastageQuery.data.totalCostMinor, currency) : "—"} icon={<BoxIcon className="h-5 w-5" />} tone="amber" />
          <table className="mt-4 w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-4">Reason</th>
                <th className="py-2 pr-4">Entries</th>
                <th className="py-2 pr-4">Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(wastageQuery.data?.byReasonCode ?? []).map((row) => (
                <tr key={row.reasonCode}>
                  <td className="py-2 pr-4 font-medium text-slate-900">{row.reasonCode}</td>
                  <td className="py-2 pr-4 tabular-nums text-slate-600">{row.count}</td>
                  <td className="py-2 pr-4 tabular-nums text-slate-600">{formatMoney(row.costMinor, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {wastageQuery.isSuccess && wastageQuery.data.byReasonCode.length === 0 && <p className="py-4 text-sm text-slate-500">No wastage recorded in this range.</p>}
        </Card>

        <Card title="Purchases">
          <StatCard label="Total purchased value" value={purchaseQuery.isSuccess ? formatMoney(purchaseQuery.data.totalValueMinor, currency) : "—"} icon={<TruckIcon className="h-5 w-5" />} tone="purple" />
          <table className="mt-4 w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-4">Supplier</th>
                <th className="py-2 pr-4">Goods-received notes</th>
                <th className="py-2 pr-4">Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(purchaseQuery.data?.bySupplier ?? []).map((row) => (
                <tr key={row.supplierId}>
                  <td className="py-2 pr-4 font-medium text-slate-900">{supplierName(row.supplierId)}</td>
                  <td className="py-2 pr-4 tabular-nums text-slate-600">{row.noteCount}</td>
                  <td className="py-2 pr-4 tabular-nums text-slate-600">{formatMoney(row.valueMinor, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {purchaseQuery.isSuccess && purchaseQuery.data.bySupplier.length === 0 && <p className="py-4 text-sm text-slate-500">No purchases recorded in this range.</p>}
        </Card>

        <Card title="Supplier activity">
          {suppliers.length > 1 && (
            <select value={supplierId} onChange={(e) => setSelectedSupplierId(e.target.value)} className={`${inputClass} mb-4`}>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
          {supplierActivityQuery.isSuccess && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Purchased value" value={formatMoney(supplierActivityQuery.data.purchasedValueMinor, currency)} icon={<TruckIcon className="h-5 w-5" />} tone="purple" />
              <StatCard label="Goods-received notes" value={supplierActivityQuery.data.goodsReceivedNoteCount} icon={<ClipboardListIcon className="h-5 w-5" />} tone="teal" />
              <StatCard label="Returned quantity" value={supplierActivityQuery.data.returnedQuantity} icon={<BoxIcon className="h-5 w-5" />} tone="amber" />
              <StatCard label="Purchase returns" value={supplierActivityQuery.data.purchaseReturnCount} icon={<ReceiptIcon className="h-5 w-5" />} tone="blue" />
            </div>
          )}
          {suppliers.length === 0 && <p className="py-4 text-sm text-slate-500">No suppliers yet — add one on the Purchasing tab first.</p>}
        </Card>
      </div>
    </AppShell>
  );
}
