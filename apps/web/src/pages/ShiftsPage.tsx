import { useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  Branch,
  CashDrawerOpenEvent,
  CashMovement,
  CashMovementReasonCode,
  Shift,
  ShiftPage,
  User,
  XReport,
  ZReport,
} from "@mezbaan/contracts";
import { apiRequest, ApiError } from "../lib/api-client.js";
import { posApiRequest } from "../lib/pos-api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { formatMoney } from "../lib/format-money.js";
import { AppShell } from "../components/AppShell.js";
import { Card } from "../components/Card.js";

const inputClass = "rounded-lg border border-slate-300 px-2 py-1.5 text-xs focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple";
const primaryButtonClass = "rounded-lg bg-brand-purple px-3 py-1.5 text-xs font-medium text-white transition hover:bg-brand-purple-dark disabled:opacity-50";
const secondaryButtonClass = "rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-brand-purple hover:text-brand-purple disabled:opacity-50";

function ErrorNote({ error }: { error: unknown }): ReactElement | null {
  if (!error) return null;
  return <p className="mt-2 text-xs text-brand-red">{error instanceof ApiError ? error.message : "Something went wrong."}</p>;
}

const SHIFT_STATUS_TONE: Record<Shift["status"], string> = {
  open: "bg-brand-blue/10 text-brand-blue",
  closed: "bg-slate-100 text-slate-500",
};

/**
 * Oversight for shifts and till cash, reading/writing api-pos directly (shifts,
 * cash movements and X/Z reports all live there, same reasoning as OrdersPage).
 * Opening and closing a shift stay POS-only — closing needs a physical
 * denomination count at the till, nothing this screen can substitute for.
 * Cash-in/out and the X/mid-shift report don't have that constraint, so this
 * screen can record and read them directly, the same "oversight, not the
 * primary flow" split as OrdersPage's discount/void/refund actions.
 */
export function ShiftsPage(): ReactElement {
  const session = useAuthStore((state) => state.session);
  const token = session?.accessToken ?? null;
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);

  const branchesQuery = useQuery({
    queryKey: ["branches"],
    queryFn: () => apiRequest<Branch[]>("/branches", { token }),
    enabled: token !== null,
  });
  const branches = branchesQuery.data ?? [];
  const activeBranchId = selectedBranchId ?? branches[0]?.id ?? null;

  return (
    <AppShell title="Shifts & Cash">
      {branches.length > 1 && (
        <div className="mb-6">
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
        </div>
      )}

      {branchesQuery.isSuccess && branches.length === 0 && (
        <Card>
          <p className="text-sm text-slate-500">No branches yet — add one on the Branches page first.</p>
        </Card>
      )}

      <div className="mb-6">
        <CashMovementReasonCodesCard token={token} />
      </div>

      {activeBranchId && <ShiftListSection token={token} branchId={activeBranchId} />}
    </AppShell>
  );
}

function CashMovementReasonCodesCard({ token }: { token: string | null }): ReactElement {
  const queryClient = useQueryClient();
  const reasonCodesQuery = useQuery({
    queryKey: ["cash-movement-reason-codes"],
    queryFn: () => apiRequest<CashMovementReasonCode[]>("/cash-movement-reason-codes", { token }),
    enabled: token !== null,
  });

  const [form, setForm] = useState({ code: "", label: "" });
  const addMutation = useMutation({
    mutationFn: () => apiRequest<CashMovementReasonCode>("/cash-movement-reason-codes", { method: "PUT", body: form, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["cash-movement-reason-codes"] });
      setForm({ code: "", label: "" });
    },
  });

  return (
    <Card title="Cash movement reason codes">
      <div className="flex flex-wrap items-center gap-2">
        {(reasonCodesQuery.data ?? []).map((r) => (
          <span key={r.id} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">
            {r.label}
          </span>
        ))}
        {reasonCodesQuery.isSuccess && reasonCodesQuery.data.length === 0 && <span className="text-xs text-slate-400">No reason codes yet.</span>}
      </div>
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          addMutation.mutate();
        }}
        className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3"
      >
        <label className="space-y-1">
          <span className="block text-xs font-medium text-slate-700">Code</span>
          <input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} required className={`${inputClass} w-32`} />
        </label>
        <label className="space-y-1">
          <span className="block text-xs font-medium text-slate-700">Label</span>
          <input value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} required className={`${inputClass} w-48`} />
        </label>
        <button type="submit" disabled={addMutation.isPending} className={primaryButtonClass}>
          {addMutation.isPending ? "Adding…" : "Add reason code"}
        </button>
      </form>
      <ErrorNote error={addMutation.error} />
    </Card>
  );
}

function ShiftListSection({ token, branchId }: { token: string | null; branchId: string }): ReactElement {
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [loaded, setLoaded] = useState<Shift[]>([]);
  const [expandedShiftId, setExpandedShiftId] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["shifts", branchId, cursor],
    queryFn: () => {
      const params = new URLSearchParams({ branchId, limit: "20" });
      if (cursor) params.set("cursor", cursor);
      return posApiRequest<ShiftPage>(`/shifts?${params.toString()}`, { token });
    },
    enabled: token !== null,
  });

  const usersQuery = useQuery({
    queryKey: ["users"],
    queryFn: () => apiRequest<User[]>("/users", { token }),
    enabled: token !== null,
  });
  const users = usersQuery.data ?? [];
  const userName = (id: string): string => users.find((u) => u.id === id)?.displayName ?? id.slice(0, 8);

  const shifts = query.isSuccess ? (() => {
    const seen = new Set(loaded.map((s) => s.id));
    return [...loaded, ...query.data.items.filter((s) => !seen.has(s.id))];
  })() : loaded;

  function loadMore(): void {
    if (query.data?.nextCursor) {
      setLoaded(shifts);
      setCursor(query.data.nextCursor);
    }
  }

  return (
    <Card title="Shifts">
      {query.isLoading && shifts.length === 0 && <p className="text-sm text-slate-500">Loading shifts…</p>}
      {query.isError && <p className="text-sm text-brand-red">Couldn't load shifts.</p>}
      {query.isSuccess && shifts.length === 0 && <p className="text-sm text-slate-500">No shifts recorded for this branch yet.</p>}

      {shifts.length > 0 && (
        <ul className="-my-3 divide-y divide-slate-100">
          {shifts.map((shift) => (
            <li key={shift.id} className="py-3">
              <button
                type="button"
                onClick={() => setExpandedShiftId(expandedShiftId === shift.id ? null : shift.id)}
                className="flex w-full items-center justify-between gap-4 text-left"
              >
                <div>
                  <p className="text-sm font-medium text-slate-900">
                    Opened {new Date(shift.openedAt).toLocaleString()} by {userName(shift.openedByUserId)}
                  </p>
                  <p className="text-xs text-slate-500">
                    Opening float {formatMoney(shift.openingFloatMinor, shift.currency)}
                    {shift.closedAt && ` · Closed ${new Date(shift.closedAt).toLocaleString()}`}
                  </p>
                </div>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${SHIFT_STATUS_TONE[shift.status]}`}>{shift.status}</span>
              </button>

              {expandedShiftId === shift.id && (
                <div className="mt-3">
                  <ShiftDetailPanel token={token} shift={shift} users={users} />
                </div>
              )}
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
  );
}

const SALES_METHOD_LABELS: Record<keyof XReport["salesByMethod"], string> = {
  cash: "Cash",
  card: "Card",
  bank_transfer: "Bank transfer",
  wallet: "Wallet",
};

function SalesByMethodList({ report, currency }: { report: XReport | ZReport; currency: string }): ReactElement {
  return (
    <ul className="space-y-1 text-xs text-slate-600">
      {(Object.keys(SALES_METHOD_LABELS) as (keyof XReport["salesByMethod"])[]).map((method) => (
        <li key={method} className="flex justify-between">
          <span>{SALES_METHOD_LABELS[method]}</span>
          <span>{formatMoney(report.salesByMethod[method], currency)}</span>
        </li>
      ))}
    </ul>
  );
}

function ShiftDetailPanel({ token, shift, users }: { token: string | null; shift: Shift; users: User[] }): ReactElement {
  const queryClient = useQueryClient();
  const userName = (id: string): string => users.find((u) => u.id === id)?.displayName ?? id.slice(0, 8);

  const movementsQuery = useQuery({
    queryKey: ["cash-movements", shift.id],
    queryFn: () => posApiRequest<CashMovement[]>(`/shifts/${shift.id}/cash-movements`, { token }),
    enabled: token !== null,
  });
  const drawerOpensQuery = useQuery({
    queryKey: ["drawer-opens", shift.id],
    queryFn: () => posApiRequest<CashDrawerOpenEvent[]>(`/shifts/${shift.id}/drawer-opens`, { token }),
    enabled: token !== null,
  });
  const xReportQuery = useQuery({
    queryKey: ["x-report", shift.id],
    queryFn: () => posApiRequest<XReport>(`/shifts/${shift.id}/x-report`, { token }),
    enabled: token !== null,
  });
  const zReportQuery = useQuery({
    queryKey: ["z-report", shift.id],
    queryFn: () => posApiRequest<ZReport>(`/shifts/${shift.id}/z-report`, { token }),
    enabled: token !== null && shift.status === "closed",
  });
  const reasonCodesQuery = useQuery({
    queryKey: ["cash-movement-reason-codes"],
    queryFn: () => apiRequest<CashMovementReasonCode[]>("/cash-movement-reason-codes", { token }),
    enabled: token !== null,
  });

  const [movementForm, setMovementForm] = useState({ amountMinor: "", reasonCode: "", note: "" });
  function invalidateAfterMovement(): void {
    void queryClient.invalidateQueries({ queryKey: ["cash-movements", shift.id] });
    void queryClient.invalidateQueries({ queryKey: ["drawer-opens", shift.id] });
    void queryClient.invalidateQueries({ queryKey: ["x-report", shift.id] });
    setMovementForm({ amountMinor: "", reasonCode: "", note: "" });
  }
  const cashInMutation = useMutation({
    mutationFn: () => posApiRequest(`/shifts/${shift.id}/cash-in`, { method: "POST", body: { ...movementForm, note: movementForm.note || undefined }, token }),
    onSuccess: invalidateAfterMovement,
  });
  const cashOutMutation = useMutation({
    mutationFn: () => posApiRequest(`/shifts/${shift.id}/cash-out`, { method: "POST", body: { ...movementForm, note: movementForm.note || undefined }, token }),
    onSuccess: invalidateAfterMovement,
  });

  return (
    <div className="space-y-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">X report (mid-shift)</p>
          {xReportQuery.isLoading && <p className="text-xs text-slate-500">Loading…</p>}
          {xReportQuery.isError && <p className="text-xs text-brand-red">Couldn't load the X report.</p>}
          {xReportQuery.isSuccess && (
            <div className="rounded-md bg-white p-3 text-xs ring-1 ring-slate-200">
              <SalesByMethodList report={xReportQuery.data} currency={shift.currency} />
              <div className="mt-2 space-y-1 border-t border-slate-100 pt-2 text-slate-600">
                <p className="flex justify-between">
                  <span>Cash in / out</span>
                  <span>
                    +{formatMoney(xReportQuery.data.cashInMinor, shift.currency)} / -{formatMoney(xReportQuery.data.cashOutMinor, shift.currency)}
                  </span>
                </p>
                <p className="flex justify-between font-medium text-slate-900">
                  <span>Expected cash</span>
                  <span>{formatMoney(xReportQuery.data.expectedCashMinor, shift.currency)}</span>
                </p>
              </div>
            </div>
          )}
        </div>

        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Z report (end of shift)</p>
          {shift.status !== "closed" && <p className="text-xs text-slate-400">Available once this shift is closed at the till.</p>}
          {shift.status === "closed" && zReportQuery.isLoading && <p className="text-xs text-slate-500">Loading…</p>}
          {shift.status === "closed" && zReportQuery.isError && <p className="text-xs text-brand-red">Couldn't load the Z report.</p>}
          {shift.status === "closed" && zReportQuery.isSuccess && (
            <div className="rounded-md bg-white p-3 text-xs ring-1 ring-slate-200">
              <SalesByMethodList report={zReportQuery.data} currency={shift.currency} />
              <div className="mt-2 space-y-1 border-t border-slate-100 pt-2 text-slate-600">
                <p className="flex justify-between">
                  <span>Expected cash</span>
                  <span>{formatMoney(zReportQuery.data.expectedCashMinor, shift.currency)}</span>
                </p>
                <p className="flex justify-between">
                  <span>Counted cash</span>
                  <span>{formatMoney(zReportQuery.data.countedCashMinor, shift.currency)}</span>
                </p>
                <p className={`flex justify-between font-medium ${zReportQuery.data.overShortMinor.startsWith("-") ? "text-brand-red" : "text-slate-900"}`}>
                  <span>Over / short</span>
                  <span>{formatMoney(zReportQuery.data.overShortMinor, shift.currency)}</span>
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Cash movements</p>
        {movementsQuery.isSuccess && movementsQuery.data.length === 0 && <p className="text-xs text-slate-500">No cash-in/out recorded yet.</p>}
        {movementsQuery.isSuccess && movementsQuery.data.length > 0 && (
          <ul className="space-y-1 text-xs text-slate-600">
            {movementsQuery.data.map((m) => (
              <li key={m.id} className="flex justify-between">
                <span>
                  {m.direction === "in" ? "Cash in" : "Cash out"} ({m.reasonCode}) by {userName(m.actorUserId)}
                  {m.note ? ` — ${m.note}` : ""}
                </span>
                <span className={m.direction === "in" ? "text-brand-green" : "text-brand-red"}>
                  {m.direction === "in" ? "+" : "-"}
                  {formatMoney(m.amountMinor, m.currency)}
                </span>
              </li>
            ))}
          </ul>
        )}

        {shift.status === "open" && (
          <form
            onSubmit={(e: FormEvent) => e.preventDefault()}
            className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3"
          >
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Amount (minor units)</span>
              <input
                value={movementForm.amountMinor}
                onChange={(e) => setMovementForm({ ...movementForm, amountMinor: e.target.value })}
                type="number"
                className={`${inputClass} w-28`}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Reason</span>
              <select value={movementForm.reasonCode} onChange={(e) => setMovementForm({ ...movementForm, reasonCode: e.target.value })} className={inputClass}>
                <option value="">Select…</option>
                {(reasonCodesQuery.data ?? []).map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Note</span>
              <input value={movementForm.note} onChange={(e) => setMovementForm({ ...movementForm, note: e.target.value })} className={`${inputClass} w-40`} />
            </label>
            <button
              type="button"
              disabled={cashInMutation.isPending || !movementForm.amountMinor || !movementForm.reasonCode}
              onClick={() => cashInMutation.mutate()}
              className={primaryButtonClass}
            >
              {cashInMutation.isPending ? "Recording…" : "Cash in"}
            </button>
            <button
              type="button"
              disabled={cashOutMutation.isPending || !movementForm.amountMinor || !movementForm.reasonCode}
              onClick={() => cashOutMutation.mutate()}
              className={secondaryButtonClass}
            >
              {cashOutMutation.isPending ? "Recording…" : "Cash out"}
            </button>
          </form>
        )}
        <ErrorNote error={cashInMutation.error ?? cashOutMutation.error} />
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Drawer-open events</p>
        {drawerOpensQuery.isSuccess && drawerOpensQuery.data.length === 0 && <p className="text-xs text-slate-500">No drawer opens recorded yet.</p>}
        {drawerOpensQuery.isSuccess && drawerOpensQuery.data.length > 0 && (
          <ul className="space-y-1 text-xs text-slate-600">
            {drawerOpensQuery.data.map((e) => (
              <li key={e.id}>
                {new Date(e.createdAt).toLocaleString()}: {e.trigger.replace(/_/g, " ")} by {userName(e.actorUserId)}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
