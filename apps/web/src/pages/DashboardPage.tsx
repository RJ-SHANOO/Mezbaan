import { useMemo, useState, type ReactElement } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Branch } from "@mezbaan/contracts";
import type { DailySalesSummary, HourlySalesReport, OwnerDashboard, PaymentBreakdown } from "@mezbaan/contracts";
import { apiRequest } from "../lib/api-client.js";
import { reportsApiRequest } from "../lib/reports-api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { formatMoney } from "../lib/format-money.js";
import { AppShell } from "../components/AppShell.js";
import { Card } from "../components/Card.js";
import { StatCard } from "../components/StatCard.js";
import { CATEGORICAL_PALETTE, ChartLegend, HorizontalBarChart, VerticalBarChart } from "../components/charts.js";
import { BuildingCountIcon, CheckCircleIcon, ClockIcon, DashboardIcon } from "../components/icons.js";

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

const PAYMENT_METHOD_LABELS: Record<keyof PaymentBreakdown["byMethod"], string> = {
  cash: "Cash",
  card: "Card",
  bank_transfer: "Bank transfer",
  wallet: "Wallet",
};

/**
 * The owner's real home screen — orders, sales, profit and tax for the
 * selected period, all read from P2-40/P4-07/P4-08's own `api-reports`
 * endpoints (already built, never wired into a screen until now). Every
 * number here is live: it reflects whatever has actually been sold through
 * the real order → invoice → payment flow, nothing seeded or hand-entered.
 */
export function DashboardPage(): ReactElement {
  const session = useAuthStore((state) => state.session);
  const token = session?.accessToken ?? null;
  const [range, setRange] = useState<RangePreset>("today");
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);

  const { from, to } = useMemo(() => businessDateRange(range), [range]);
  const today = useMemo(() => isoDate(new Date()), []);

  const branchesQuery = useQuery({
    queryKey: ["branches"],
    queryFn: () => apiRequest<Branch[]>("/branches", { token }),
    enabled: token !== null,
  });
  const branches = branchesQuery.data ?? [];
  const activeBranchId = selectedBranchId ?? branches[0]?.id ?? null;

  const ownerDashboardQuery = useQuery({
    queryKey: ["reports", "owner-dashboard", from, to],
    queryFn: () => reportsApiRequest<OwnerDashboard>(`/reports/owner-dashboard?fromBusinessDate=${from}&toBusinessDate=${to}`, token),
    enabled: token !== null,
  });

  const dailySummaryQuery = useQuery({
    queryKey: ["reports", "daily-summary", activeBranchId, today],
    queryFn: () => reportsApiRequest<DailySalesSummary>(`/reports/daily-summary?branchId=${activeBranchId}&businessDate=${today}`, token),
    enabled: token !== null && activeBranchId !== null,
  });

  const paymentBreakdownQuery = useQuery({
    queryKey: ["reports", "payment-breakdown", activeBranchId, today],
    queryFn: () => reportsApiRequest<PaymentBreakdown>(`/reports/payment-breakdown?branchId=${activeBranchId}&businessDate=${today}`, token),
    enabled: token !== null && activeBranchId !== null,
  });

  const byHourQuery = useQuery({
    queryKey: ["reports", "by-hour", activeBranchId, from, to],
    queryFn: () => reportsApiRequest<HourlySalesReport>(`/reports/by-hour?branchId=${activeBranchId}&fromBusinessDate=${from}&toBusinessDate=${to}`, token),
    enabled: token !== null && activeBranchId !== null,
  });

  const ownerDashboard = ownerDashboardQuery.data;
  const dailySummary = dailySummaryQuery.data;
  const currency = ownerDashboard?.branches[0]?.currency ?? dailySummary?.currency ?? "PKR";

  const paymentChartData = paymentBreakdownQuery.data
    ? (Object.keys(PAYMENT_METHOD_LABELS) as (keyof PaymentBreakdown["byMethod"])[])
        .map((method) => ({ label: PAYMENT_METHOD_LABELS[method], value: Number(paymentBreakdownQuery.data!.byMethod[method]) }))
        .filter((entry) => entry.value > 0)
    : [];

  const hourChartData = byHourQuery.data?.buckets.map((bucket) => ({ label: String(bucket.hour).padStart(2, "0"), value: Number(bucket.grossSalesMinor) })) ?? [];

  const branchChartData = ownerDashboard && ownerDashboard.branches.length > 1 ? ownerDashboard.branches.map((b) => ({ label: b.branchName, value: Number(b.revenueMinor) })) : [];

  return (
    <AppShell title="Dashboard">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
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
        </div>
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
              label="Orders today"
              value={dailySummaryQuery.isSuccess ? dailySummary!.orderCount : "—"}
              icon={<CheckCircleIcon className="h-5 w-5" />}
              tone="purple"
            />
            <StatCard
              label="Gross sales today"
              value={dailySummaryQuery.isSuccess ? formatMoney(dailySummary!.grossSalesMinor, dailySummary!.currency) : "—"}
              icon={<DashboardIcon className="h-5 w-5" />}
              tone="teal"
            />
            <StatCard
              label={`Estimated profit (${RANGE_LABELS[range].toLowerCase()})`}
              value={ownerDashboardQuery.isSuccess ? formatMoney(ownerDashboard!.totalEstimatedProfitMinor, currency) : "—"}
              icon={<BuildingCountIcon className="h-5 w-5" />}
              tone="green"
            />
            <StatCard
              label={`Tax collected (${RANGE_LABELS[range].toLowerCase()})`}
              value={ownerDashboardQuery.isSuccess ? formatMoney(ownerDashboard!.totalTaxCollectedMinor, currency) : "—"}
              icon={<ClockIcon className="h-5 w-5" />}
              tone="amber"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card title={`Sales by hour — ${RANGE_LABELS[range]}`}>
              {byHourQuery.isLoading ? (
                <p className="text-sm text-slate-400">Loading…</p>
              ) : (
                <VerticalBarChart data={hourChartData} valueFormatter={(v) => formatMoney(String(Math.round(v)), byHourQuery.data?.currency ?? currency)} />
              )}
            </Card>

            <Card title="Payment methods — today">
              {paymentBreakdownQuery.isLoading ? (
                <p className="text-sm text-slate-400">Loading…</p>
              ) : (
                <>
                  <HorizontalBarChart
                    data={paymentChartData}
                    colors={CATEGORICAL_PALETTE}
                    valueFormatter={(v) => formatMoney(String(Math.round(v)), paymentBreakdownQuery.data?.currency ?? currency)}
                  />
                  {paymentChartData.length > 1 && (
                    <div className="mt-3">
                      <ChartLegend items={paymentChartData.map((entry, i) => ({ label: entry.label, color: CATEGORICAL_PALETTE[i]! }))} />
                    </div>
                  )}
                </>
              )}
            </Card>

            {branchChartData.length > 0 && (
              <Card title={`Revenue by branch — ${RANGE_LABELS[range]}`}>
                <HorizontalBarChart data={branchChartData} valueFormatter={(v) => formatMoney(String(Math.round(v)), currency)} />
              </Card>
            )}

            <Card title="Top products">
              <p className="text-sm text-slate-400">
                Product-level sales run through a separate analytics pipeline (ClickHouse via Kafka) that catches up asynchronously after a sale — it isn&apos;t caught up yet in
                this environment. Every other number on this page reads straight from the primary database and is live.
              </p>
            </Card>
          </div>
        </>
      )}
    </AppShell>
  );
}
