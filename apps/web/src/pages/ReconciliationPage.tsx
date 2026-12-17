import { useState, type ReactElement } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Branch, ReconciliationFlag, ReconciliationFlagPage } from "@mezbaan/contracts";
import { apiRequest } from "../lib/api-client.js";
import { reportsApiRequest } from "../lib/reports-api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { AppShell } from "../components/AppShell.js";
import { Card } from "../components/Card.js";

const secondaryButtonClass = "rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-brand-purple hover:text-brand-purple disabled:opacity-50";

const FIELD_LABELS: Record<string, string> = {
  subtotalMinor: "Subtotal",
  serviceChargeMinor: "Service charge",
  taxMinor: "Tax",
  totalMinor: "Total",
};

/**
 * P2-26's review queue: invoices where the server's own recalculation came
 * out different from what was recorded. Read-only (ReconciliationService
 * only ever lists flags, there's no "mark reviewed" endpoint — the flag is
 * the permanent record, not a todo to clear), served from api-reports
 * (reports.view) so a slow reports process can never hold up a sale.
 */
export function ReconciliationPage(): ReactElement {
  const session = useAuthStore((state) => state.session);
  const token = session?.accessToken ?? null;
  const [branchId, setBranchId] = useState<string>("");
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [loaded, setLoaded] = useState<ReconciliationFlag[]>([]);

  const branchesQuery = useQuery({
    queryKey: ["branches"],
    queryFn: () => apiRequest<Branch[]>("/branches", { token }),
    enabled: token !== null,
  });
  const branches = branchesQuery.data ?? [];

  function resetAndFilter(nextBranchId: string): void {
    setBranchId(nextBranchId);
    setCursor(undefined);
    setLoaded([]);
  }

  const query = useQuery({
    queryKey: ["reconciliation-flags", branchId, cursor],
    queryFn: () => {
      const params = new URLSearchParams({ limit: "20" });
      if (branchId) params.set("branchId", branchId);
      if (cursor) params.set("cursor", cursor);
      return reportsApiRequest<ReconciliationFlagPage>(`/reconciliation-flags?${params.toString()}`, token);
    },
    enabled: token !== null,
  });

  const flags = query.isSuccess
    ? (() => {
        const seen = new Set(loaded.map((f) => f.id));
        return [...loaded, ...query.data.items.filter((f) => !seen.has(f.id))];
      })()
    : loaded;

  function loadMore(): void {
    if (query.data?.nextCursor) {
      setLoaded(flags);
      setCursor(query.data.nextCursor);
    }
  }

  return (
    <AppShell title="Reconciliation">
      <div className="mb-6">
        <select
          value={branchId}
          onChange={(e) => resetAndFilter(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-brand-purple focus:outline-none"
        >
          <option value="">All branches</option>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </div>

      <Card title="Flagged invoices">
        <p className="mb-4 text-xs text-slate-500">
          An invoice lands here when the server's own recalculation of a synced sale doesn't match what was recorded — the recorded sale is never
          silently changed, this is a permanent record for review.
        </p>

        {query.isLoading && flags.length === 0 && <p className="text-sm text-slate-500">Loading…</p>}
        {query.isError && <p className="text-sm text-brand-red">Couldn't load reconciliation flags.</p>}
        {query.isSuccess && flags.length === 0 && <p className="text-sm text-slate-500">No mismatches flagged — every reconciled sale matched.</p>}

        {flags.length > 0 && (
          <ul className="-my-3 divide-y divide-slate-100">
            {flags.map((flag) => (
              <li key={flag.id} className="py-3">
                <div className="flex items-center justify-between gap-4">
                  <p className="text-sm font-medium text-slate-900">
                    Order {flag.orderId.slice(0, 8)} · Invoice {flag.invoiceId.slice(0, 8)}
                  </p>
                  <span className="text-xs text-slate-500">{new Date(flag.createdAt).toLocaleString()}</span>
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {flag.mismatchedFields.map((field) => (
                    <span key={field} className="rounded-full bg-brand-red/10 px-2 py-0.5 text-xs font-medium text-brand-red">
                      {FIELD_LABELS[field] ?? field}
                    </span>
                  ))}
                </div>
                <table className="mt-2 w-full max-w-md text-xs text-slate-600">
                  <thead>
                    <tr className="text-left text-slate-400">
                      <th className="font-normal">Field</th>
                      <th className="font-normal">Recorded</th>
                      <th className="font-normal">Recalculated</th>
                    </tr>
                  </thead>
                  <tbody>
                    <ReconciliationRow label="Subtotal" stored={flag.storedSubtotalMinor} expected={flag.expectedSubtotalMinor} />
                    <ReconciliationRow label="Service charge" stored={flag.storedServiceChargeMinor} expected={flag.expectedServiceChargeMinor} />
                    <ReconciliationRow label="Tax" stored={flag.storedTaxMinor} expected={flag.expectedTaxMinor} />
                    <ReconciliationRow label="Total" stored={flag.storedTotalMinor} expected={flag.expectedTotalMinor} />
                  </tbody>
                </table>
              </li>
            ))}
          </ul>
        )}

        {query.data?.nextCursor && (
          <button type="button" onClick={loadMore} disabled={query.isFetching} className={`${secondaryButtonClass} mt-4`}>
            {query.isFetching ? "Loading…" : "Load more"}
          </button>
        )}
      </Card>
    </AppShell>
  );
}

function ReconciliationRow({ label, stored, expected }: { label: string; stored: string; expected: string }): ReactElement {
  const mismatched = stored !== expected;
  return (
    <tr>
      <td className="py-0.5">{label}</td>
      <td className={`py-0.5 ${mismatched ? "font-semibold text-brand-red" : ""}`}>{stored}</td>
      <td className={`py-0.5 ${mismatched ? "font-semibold text-brand-red" : ""}`}>{expected}</td>
    </tr>
  );
}
