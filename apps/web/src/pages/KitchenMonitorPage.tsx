import { useEffect, useState, type ReactElement } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Branch, KitchenStation, KitchenTicket, PrepTimeReport, Product } from "@mezbaan/contracts";
import { apiRequest, ApiError } from "../lib/api-client.js";
import { reportsApiRequest, ReportsApiError } from "../lib/reports-api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { AppShell } from "../components/AppShell.js";
import { Card } from "../components/Card.js";

const inputClass = "rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple";
const TICKET_POLL_MS = 5000;
const WARNING_MS = 5 * 60 * 1000;
const LATE_MS = 10 * 60 * 1000;

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function ErrorNote({ error }: { error: unknown }): ReactElement | null {
  if (!error) return null;
  const message = error instanceof ApiError || error instanceof ReportsApiError ? error.message : "Something went wrong.";
  return <p className="mt-3 text-sm text-brand-red">{message}</p>;
}

/** Same two thresholds the real desktop Kitchen Display uses
 * (apps/desktop/src/kitchen/App.tsx) — this page is a read-only mirror of
 * that screen for the web admin, not a second, different definition of
 * "late". */
function elapsedTone(firedAt: string, now: number): "green" | "amber" | "red" {
  const ms = now - new Date(firedAt).getTime();
  if (ms >= LATE_MS) return "red";
  if (ms >= WARNING_MS) return "amber";
  return "green";
}
function elapsedLabel(firedAt: string, now: number): string {
  const totalSeconds = Math.max(0, Math.floor((now - new Date(firedAt).getTime()) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}
const TONE_CLASSES: Record<"green" | "amber" | "red", string> = {
  green: "bg-brand-green/10 text-brand-green",
  amber: "bg-amber-100 text-amber-700",
  red: "bg-brand-red/10 text-brand-red",
};

function LiveTicketsSection({ token, branchId }: { token: string | null; branchId: string | null }): ReactElement {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  const ticketsQuery = useQuery({
    queryKey: ["kitchen-tickets", branchId],
    queryFn: () => apiRequest<KitchenTicket[]>(`/kitchen-tickets?branchId=${branchId}`, { token }),
    enabled: token !== null && branchId !== null,
    refetchInterval: TICKET_POLL_MS,
  });

  return (
    <Card title="Live kitchen tickets" action={<span className="text-xs text-slate-400">Refreshes every 5s — same view the Kitchen Display shows</span>}>
      <ErrorNote error={ticketsQuery.error} />
      <div className="flex flex-col gap-3">
        {(ticketsQuery.data ?? []).map((ticket) => {
          const tone = elapsedTone(ticket.firedAt, now);
          return (
            <div key={`${ticket.orderId}-${ticket.firedAt}-${ticket.stationId ?? "none"}`} className="rounded-lg border border-slate-200 p-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="font-medium text-slate-900">
                    {ticket.orderType === "dine_in" ? "Dine-in" : ticket.orderType === "takeaway" ? "Takeaway" : "Delivery"}
                    {ticket.rush && <span className="ml-2 rounded-full bg-brand-red/10 px-2 py-0.5 text-xs font-semibold text-brand-red">RUSH</span>}
                  </p>
                  <p className="text-sm text-slate-500">{ticket.stationName ?? "Unrouted"}</p>
                </div>
                <span className={`rounded-full px-3 py-1 text-sm font-mono font-semibold ${TONE_CLASSES[tone]}`}>{elapsedLabel(ticket.firedAt, now)}</span>
              </div>
              <ul className="mt-3 space-y-1">
                {ticket.items.map((item) => (
                  <li key={item.orderItemId} className={`text-sm ${item.voided ? "text-slate-400 line-through" : "text-slate-700"}`}>
                    {item.quantity}× {item.name}
                    {item.modifiers.length > 0 && <span className="text-slate-500"> ({item.modifiers.map((m) => `${m.quantity > 1 ? `${m.quantity}× ` : ""}${m.name}`).join(", ")})</span>}
                    {item.notes && <span className="text-slate-500"> — {item.notes}</span>}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        {ticketsQuery.isSuccess && ticketsQuery.data.length === 0 && <p className="py-4 text-sm text-slate-500">No tickets in queue right now.</p>}
      </div>
    </Card>
  );
}

function PrepTimeReportSection({ token, branchId, products, stations }: { token: string | null; branchId: string | null; products: Product[]; stations: KitchenStation[] }): ReactElement {
  const [businessDate, setBusinessDate] = useState(() => isoDate(new Date()));

  const reportQuery = useQuery({
    queryKey: ["reports", "kitchen-prep-time", branchId, businessDate],
    queryFn: () => reportsApiRequest<PrepTimeReport>(`/reports/kitchen/prep-time?branchId=${branchId}&businessDate=${businessDate}`, token),
    enabled: token !== null && branchId !== null,
  });

  const stationName = (id: string | null): string => (id ? (stations.find((s) => s.id === id)?.name ?? "—") : "Unrouted");
  const productName = (id: string | null): string => (id ? (products.find((p) => p.id === id)?.name ?? "—") : "—");

  function formatSeconds(seconds: number): string {
    const minutes = Math.floor(seconds / 60);
    const rest = Math.round(seconds % 60);
    return `${minutes}m ${rest}s`;
  }

  return (
    <Card
      title="Kitchen prep time report"
      action={
        <label className="flex items-center gap-2 text-sm text-slate-600">
          Business date
          <input type="date" value={businessDate} onChange={(e) => setBusinessDate(e.target.value)} className={`${inputClass} py-1.5`} />
        </label>
      }
    >
      <ErrorNote error={reportQuery.error} />
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
              <th className="py-2 pr-4">Station</th>
              <th className="py-2 pr-4">Product</th>
              <th className="py-2 pr-4">Tickets</th>
              <th className="py-2 pr-4">Avg</th>
              <th className="py-2 pr-4">Min</th>
              <th className="py-2">Max</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(reportQuery.data?.entries ?? []).map((entry, i) => (
              <tr key={i}>
                <td className="py-2 pr-4 text-slate-600">{stationName(entry.stationId)}</td>
                <td className="py-2 pr-4 font-medium text-slate-900">{productName(entry.productId)}</td>
                <td className="py-2 pr-4 text-slate-600">{entry.ticketCount}</td>
                <td className="py-2 pr-4 text-slate-600">{formatSeconds(entry.avgPrepTimeSeconds)}</td>
                <td className="py-2 pr-4 text-slate-600">{formatSeconds(entry.minPrepTimeSeconds)}</td>
                <td className="py-2 text-slate-600">{formatSeconds(entry.maxPrepTimeSeconds)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {reportQuery.isSuccess && reportQuery.data.entries.length === 0 && <p className="py-4 text-sm text-slate-500">No tickets were bumped on this business date yet.</p>}
      </div>
    </Card>
  );
}

/**
 * A read-only web-admin mirror of what the desktop Kitchen Display already
 * shows live, plus the historical prep-time report (P3-06) that had no
 * screen until now. Deliberately view-only — closing an order and taking
 * payment stays a POS-terminal action (section 4: only api-pos processes
 * sales), so this page never tries to bump/recall or touch money; it reads
 * the same `KitchenTicketsController` the Kitchen Display's own JWT-ready
 * sibling was always meant to serve (see kitchen.module.ts's own docs for
 * the real gap this closes — that controller existed but was never
 * actually reachable from apps/web until now).
 */
export function KitchenMonitorPage(): ReactElement {
  const session = useAuthStore((state) => state.session);
  const token = session?.accessToken ?? null;
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);

  const branchesQuery = useQuery({ queryKey: ["branches"], queryFn: () => apiRequest<Branch[]>("/branches", { token }), enabled: token !== null });
  const branches = branchesQuery.data ?? [];
  const branchId = selectedBranchId ?? branches[0]?.id ?? null;

  const productsQuery = useQuery({ queryKey: ["products", ""], queryFn: () => apiRequest<Product[]>("/products", { token }), enabled: token !== null });
  const stationsQuery = useQuery({
    queryKey: ["kitchen-stations", branchId],
    queryFn: () => apiRequest<KitchenStation[]>(`/kitchen-stations?branchId=${branchId}`, { token }),
    enabled: token !== null && branchId !== null,
  });

  return (
    <AppShell title="Kitchen">
      <div className="mb-6">
        {branches.length > 1 && (
          <select value={branchId ?? ""} onChange={(e) => setSelectedBranchId(e.target.value)} className={inputClass}>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="flex flex-col gap-6">
        <LiveTicketsSection token={token} branchId={branchId} />
        <PrepTimeReportSection token={token} branchId={branchId} products={productsQuery.data ?? []} stations={stationsQuery.data ?? []} />
      </div>
    </AppShell>
  );
}
