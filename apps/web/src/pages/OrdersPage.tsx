import { useMemo, useState, type ReactElement } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Branch, OrderStatusSummary } from "@mezbaan/contracts";
import { apiRequest } from "../lib/api-client.js";
import { reportsApiRequest } from "../lib/reports-api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { AppShell } from "../components/AppShell.js";
import { Card } from "../components/Card.js";
import { StatCard } from "../components/StatCard.js";
import { CheckCircleIcon, ClockIcon, DashboardIcon, PauseCircleIcon } from "../components/icons.js";

type RangePreset = "today" | "7d" | "30d";
const RANGE_LABELS: Record<RangePreset, string> = { today: "Today", "7d": "Last 7 days", "30d": "Last 30 days" };
const RANGE_DAYS: Record<RangePreset, number> = { today: 0, "7d": 6, "30d": 29 };

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function businessDateRange(preset: RangePreset): { from: string; to: string } {
  const to = new Date();
  const from = new Date(to);
  from.setDate(from.getDate() - RANGE_DAYS[preset]);
  return { from: isoDate(from), to: isoDate(to) };
}

const STATUS_LABELS: Record<keyof OrderStatusSummary["byStatus"], string> = {
  open: "Open",
  held: "Held",
  closed: "Closed",
  cancelled: "Cancelled",
};

/**
 * The orders screen: how many orders came in, how many are still pending
 * (open or held) and how many are completed (closed), for the selected
 * branch and period — reads `/reports/order-status-summary`
 * (SalesReportsService.getOrderStatusSummary), so a slow or broken reports
 * process delays this screen without ever blocking a real sale.
 */
export function OrdersPage(): ReactElement {
  const session = useAuthStore((state) => state.session);
  const token = session?.accessToken ?? null;
  const [range, setRange] = useState<RangePreset>("today");
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);

  const { from, to } = useMemo(() => businessDateRange(range), [range]);

  const branchesQuery = useQuery({
    queryKey: ["branches"],
    queryFn: () => apiRequest<Branch[]>("/branches", { token }),
    enabled: token !== null,
  });
  const branches = branchesQuery.data ?? [];
  const activeBranchId = selectedBranchId ?? branches[0]?.id ?? null;

  const summaryQuery = useQuery({
    queryKey: ["reports", "order-status-summary", activeBranchId, from, to],
    queryFn: () =>
      reportsApiRequest<OrderStatusSummary>(`/reports/order-status-summary?branchId=${activeBranchId}&fromBusinessDate=${from}&toBusinessDate=${to}`, token),
    enabled: token !== null && activeBranchId !== null,
  });

  const summary = summaryQuery.data;

  return (
    <AppShell title="Orders">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        {branches.length > 1 && (
          <select
            value={activeBranchId ?? ""}
            onChange={(e) => setSelectedBranchId(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-brand-purple focus:outline-none"
          >
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}
        <div className="flex rounded-lg border border-slate-200 bg-white p-1">
          {(Object.keys(RANGE_LABELS) as RangePreset[]).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setRange(preset)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${range === preset ? "bg-brand-purple text-white" : "text-slate-600 hover:bg-slate-50"}`}
            >
              {RANGE_LABELS[preset]}
            </button>
          ))}
        </div>
      </div>

      {branchesQuery.isSuccess && branches.length === 0 && (
        <Card>
          <p className="text-sm text-slate-500">No branches yet — add one on the Branches page first.</p>
        </Card>
      )}

      {activeBranchId && (
        <>
          <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label={`Orders — ${RANGE_LABELS[range].toLowerCase()}`}
              value={summaryQuery.isSuccess ? summary!.totalCount : "—"}
              icon={<DashboardIcon className="h-5 w-5" />}
              tone="purple"
            />
            <StatCard
              label="Pending"
              value={summaryQuery.isSuccess ? summary!.pendingCount : "—"}
              icon={<ClockIcon className="h-5 w-5" />}
              tone="amber"
            />
            <StatCard
              label="Completed"
              value={summaryQuery.isSuccess ? summary!.completedCount : "—"}
              icon={<CheckCircleIcon className="h-5 w-5" />}
              tone="green"
            />
            <StatCard
              label="Cancelled"
              value={summaryQuery.isSuccess ? summary!.cancelledCount : "—"}
              icon={<PauseCircleIcon className="h-5 w-5" />}
              tone="red"
            />
          </div>

          <Card title="By status">
            {summaryQuery.isLoading && <p className="text-sm text-slate-500">Loading orders…</p>}
            {summaryQuery.isError && <p className="text-sm text-brand-red">Couldn't load the order summary.</p>}
            {summaryQuery.isSuccess && summary!.totalCount === 0 && <p className="text-sm text-slate-500">No orders in this period yet.</p>}
            {summaryQuery.isSuccess && summary!.totalCount > 0 && (
              <ul className="-my-4 divide-y divide-slate-100">
                {(Object.keys(STATUS_LABELS) as (keyof OrderStatusSummary["byStatus"])[]).map((status) => (
                  <li key={status} className="flex items-center justify-between py-4 first:pt-0 last:pb-0">
                    <span className="text-sm font-medium text-slate-700">{STATUS_LABELS[status]}</span>
                    <span className="text-sm text-slate-900">{summary!.byStatus[status]}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </AppShell>
  );
}
