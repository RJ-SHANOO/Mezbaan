import { useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AuditLog,
  AuditLogPage,
  BillingPlan,
  PlatformRevenue,
  RestaurantDetail,
  RestaurantStatus,
  RestaurantSummary,
  SettlementBalance,
  SettlementPayment,
  SettlementStatement,
} from "@mezbaan/contracts";
import { apiRequest, ApiError } from "../lib/api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { navigate } from "../lib/router.js";
import { formatMoney } from "../lib/format-money.js";
import { Card } from "../components/Card.js";

const inputClass = "rounded-lg border border-slate-300 px-2 py-1.5 text-xs focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple";
const primaryButtonClass = "rounded-lg bg-brand-purple px-3 py-1.5 text-xs font-medium text-white transition hover:bg-brand-purple-dark disabled:opacity-50";
const secondaryButtonClass = "rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-brand-purple hover:text-brand-purple disabled:opacity-50";

function ErrorNote({ error }: { error: unknown }): ReactElement | null {
  if (!error) return null;
  return <p className="mt-2 text-xs text-brand-red">{error instanceof ApiError ? error.message : "Something went wrong."}</p>;
}

const PLAN_TYPE_LABELS: Record<BillingPlan["planType"], string> = {
  commission_only: "Commission only",
  hybrid: "Fixed fee + commission",
};

/**
 * P3-39/P3-40: the Super Admin home — restaurant list/status/support-tool
 * detail, billing plans, settlement payments, platform revenue and every
 * restaurant's own audit trail (with its actingAsSuperAdmin flag, the
 * "clear visible notice" rule 40 itself asks for). Every call here hits a
 * super-admin-only route; there's no tenant to scope this shell to, which
 * is why it doesn't use AppShell's branch-scoped nav at all.
 */
export function SuperAdminPage(): ReactElement {
  const clearSession = useAuthStore((state) => state.clearSession);

  function handleLogout(): void {
    clearSession();
    navigate("/super-admin-login");
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="flex h-16 items-center justify-between bg-slate-900 px-8">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-purple text-sm font-bold text-white">M</span>
          <span className="text-base font-bold text-white">Mezbaan · Super Admin</span>
        </div>
        <button type="button" onClick={handleLogout} className="text-sm font-medium text-slate-300 hover:text-white">
          Log out
        </button>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 px-8 py-6">
        <PlatformRevenueCard />
        <RestaurantsCard />
      </main>
    </div>
  );
}

function PlatformRevenueCard(): ReactElement {
  const session = useAuthStore((state) => state.session);
  const token = session?.accessToken ?? null;
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const query = useQuery({
    queryKey: ["platform-revenue", from, to],
    queryFn: () => {
      const params = new URLSearchParams();
      if (from) params.set("from", new Date(from).toISOString());
      if (to) params.set("to", new Date(to).toISOString());
      const qs = params.toString();
      return apiRequest<PlatformRevenue>(`/platform/revenue${qs ? `?${qs}` : ""}`, { token });
    },
    enabled: token !== null,
  });

  return (
    <Card title="Platform revenue">
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <label className="space-y-1">
          <span className="block text-xs font-medium text-slate-700">From</span>
          <input value={from} onChange={(e) => setFrom(e.target.value)} type="date" className={inputClass} />
        </label>
        <label className="space-y-1">
          <span className="block text-xs font-medium text-slate-700">To</span>
          <input value={to} onChange={(e) => setTo(e.target.value)} type="date" className={inputClass} />
        </label>
        <span className="text-xs text-slate-400">Leave blank for unbounded.</span>
      </div>
      {query.isLoading && <p className="text-sm text-slate-500">Loading…</p>}
      {query.isError && <p className="text-sm text-brand-red">Couldn't load platform revenue.</p>}
      {query.isSuccess && query.data.byCurrency.length === 0 && <p className="text-sm text-slate-500">No commission or fee revenue recorded yet.</p>}
      {query.isSuccess && query.data.byCurrency.length > 0 && (
        <ul className="flex flex-wrap gap-4">
          {query.data.byCurrency.map((entry) => (
            <li key={entry.currency} className="rounded-lg bg-slate-50 px-4 py-2">
              <p className="text-xs text-slate-500">{entry.currency}</p>
              <p className="text-lg font-semibold text-slate-900">{formatMoney(entry.totalAmountMinor, entry.currency)}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function RestaurantsCard(): ReactElement {
  const session = useAuthStore((state) => state.session);
  const token = session?.accessToken ?? null;
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["super-admin-restaurants"],
    queryFn: () => apiRequest<RestaurantSummary[]>("/restaurants", { token }),
    enabled: token !== null,
  });

  return (
    <Card title="Restaurants">
      {query.isLoading && <p className="text-sm text-slate-500">Loading…</p>}
      {query.isError && <p className="text-sm text-brand-red">Couldn't load restaurants.</p>}
      {query.isSuccess && query.data.length === 0 && <p className="text-sm text-slate-500">No restaurants yet.</p>}

      {query.isSuccess && query.data.length > 0 && (
        <ul className="-my-3 divide-y divide-slate-100">
          {query.data.map((restaurant) => (
            <li key={restaurant.id} className="py-3">
              <button
                type="button"
                onClick={() => setExpandedId(expandedId === restaurant.id ? null : restaurant.id)}
                className="flex w-full items-center justify-between gap-4 text-left"
              >
                <div>
                  <p className="text-sm font-medium text-slate-900">{restaurant.name}</p>
                  <p className="text-xs text-slate-500">
                    {restaurant.slug} · {restaurant.branchCount} branch{restaurant.branchCount === 1 ? "" : "es"} · {restaurant.deviceCount} device
                    {restaurant.deviceCount === 1 ? "" : "s"} · {PLAN_TYPE_LABELS[restaurant.billingPlan.planType]}
                  </p>
                </div>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${restaurant.status === "active" ? "bg-brand-green/10 text-brand-green" : "bg-brand-red/10 text-brand-red"}`}>
                  {restaurant.status}
                </span>
              </button>

              {expandedId === restaurant.id && (
                <div className="mt-3">
                  <RestaurantDetailPanel token={token} restaurantId={restaurant.id} onChanged={() => void query.refetch()} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function RestaurantDetailPanel({ token, restaurantId, onChanged }: { token: string | null; restaurantId: string; onChanged: () => void }): ReactElement {
  const detailQuery = useQuery({
    queryKey: ["super-admin-restaurant", restaurantId],
    queryFn: () => apiRequest<RestaurantDetail>(`/restaurants/${restaurantId}`, { token }),
    enabled: token !== null,
  });

  const statusMutation = useMutation({
    mutationFn: (status: RestaurantStatus) => apiRequest<RestaurantSummary>(`/restaurants/${restaurantId}/status`, { method: "PUT", body: { status }, token }),
    onSuccess: () => {
      void detailQuery.refetch();
      onChanged();
    },
  });

  if (!detailQuery.isSuccess) {
    return <p className="text-xs text-slate-500">{detailQuery.isError ? "Couldn't load this restaurant." : "Loading…"}</p>;
  }
  const restaurant = detailQuery.data;

  return (
    <div className="space-y-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => statusMutation.mutate(restaurant.status === "active" ? "suspended" : "active")}
          disabled={statusMutation.isPending}
          className={secondaryButtonClass}
        >
          {statusMutation.isPending ? "Updating…" : restaurant.status === "active" ? "Suspend restaurant" : "Reactivate restaurant"}
        </button>
      </div>
      <ErrorNote error={statusMutation.error} />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Branches</p>
          <ul className="space-y-1 text-xs text-slate-600">
            {restaurant.branches.map((b) => (
              <li key={b.id}>
                {b.name} <span className="text-slate-400">({b.status})</span>
              </li>
            ))}
            {restaurant.branches.length === 0 && <li className="text-slate-400">None yet.</li>}
          </ul>
        </div>
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Devices</p>
          <ul className="space-y-1 text-xs text-slate-600">
            {restaurant.devices.map((d) => (
              <li key={d.id}>
                {d.label} <span className="text-slate-400">({d.deviceType.replace(/_/g, " ")}, {d.status})</span>
              </li>
            ))}
            {restaurant.devices.length === 0 && <li className="text-slate-400">None paired yet.</li>}
          </ul>
        </div>
      </div>

      {restaurant.outstandingSettlements.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Outstanding settlements</p>
          <ul className="flex flex-wrap gap-3 text-xs text-slate-700">
            {restaurant.outstandingSettlements.map((o) => (
              <li key={o.currency} className="rounded-md bg-white px-3 py-1 ring-1 ring-slate-200">
                {formatMoney(o.remainingAmountMinor, o.currency)}
              </li>
            ))}
          </ul>
        </div>
      )}

      <BillingPlanSection token={token} restaurantId={restaurantId} currentPlan={restaurant.billingPlan} />
      <SettlementStatementsSection token={token} restaurantId={restaurantId} />
      <AuditLogSection token={token} restaurantId={restaurantId} />
    </div>
  );
}

function BillingPlanSection({ token, restaurantId, currentPlan }: { token: string | null; restaurantId: string; currentPlan: BillingPlan }): ReactElement {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({
    planType: currentPlan.planType,
    fixedFeeMinor: currentPlan.fixedFeeMinor ?? "",
    fixedFeeCurrency: currentPlan.fixedFeeCurrency ?? "PKR",
    billingCycle: currentPlan.billingCycle,
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      apiRequest<BillingPlan>(`/restaurants/${restaurantId}/billing-plan`, {
        method: "PUT",
        body: {
          planType: form.planType,
          billingCycle: form.billingCycle,
          ...(form.planType === "hybrid" ? { fixedFeeMinor: form.fixedFeeMinor, fixedFeeCurrency: form.fixedFeeCurrency } : {}),
        },
        token,
      }),
    onSuccess: () => setEditing(false),
  });

  return (
    <div className="border-t border-slate-100 pt-3">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Billing plan</p>
        {!editing && (
          <button type="button" onClick={() => setEditing(true)} className={secondaryButtonClass}>
            Edit
          </button>
        )}
      </div>
      {!editing && (
        <p className="text-xs text-slate-700">
          {PLAN_TYPE_LABELS[currentPlan.planType]} · {currentPlan.billingCycle}
          {currentPlan.fixedFeeMinor && currentPlan.fixedFeeCurrency ? ` · ${formatMoney(currentPlan.fixedFeeMinor, currentPlan.fixedFeeCurrency)} fixed fee` : ""}
        </p>
      )}
      {editing && (
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
          className="flex flex-wrap items-end gap-2"
        >
          <label className="space-y-1">
            <span className="block text-xs font-medium text-slate-700">Plan type</span>
            <select value={form.planType} onChange={(e) => setForm({ ...form, planType: e.target.value as BillingPlan["planType"] })} className={inputClass}>
              <option value="commission_only">Commission only</option>
              <option value="hybrid">Fixed fee + commission</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="block text-xs font-medium text-slate-700">Billing cycle</span>
            <select value={form.billingCycle} onChange={(e) => setForm({ ...form, billingCycle: e.target.value as BillingPlan["billingCycle"] })} className={inputClass}>
              <option value="weekly">Weekly</option>
              <option value="biweekly">Biweekly</option>
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
            </select>
          </label>
          {form.planType === "hybrid" && (
            <>
              <label className="space-y-1">
                <span className="block text-xs font-medium text-slate-700">Fixed fee (minor units)</span>
                <input value={form.fixedFeeMinor} onChange={(e) => setForm({ ...form, fixedFeeMinor: e.target.value })} type="number" className={`${inputClass} w-28`} />
              </label>
              <label className="space-y-1">
                <span className="block text-xs font-medium text-slate-700">Currency</span>
                <input value={form.fixedFeeCurrency} onChange={(e) => setForm({ ...form, fixedFeeCurrency: e.target.value })} className={`${inputClass} w-20`} />
              </label>
            </>
          )}
          <button type="submit" disabled={saveMutation.isPending} className={primaryButtonClass}>
            {saveMutation.isPending ? "Saving…" : "Save"}
          </button>
          <button type="button" onClick={() => setEditing(false)} className={secondaryButtonClass}>
            Cancel
          </button>
        </form>
      )}
      <ErrorNote error={saveMutation.error} />
    </div>
  );
}

function SettlementStatementsSection({ token, restaurantId }: { token: string | null; restaurantId: string }): ReactElement {
  const [expandedStatementId, setExpandedStatementId] = useState<string | null>(null);
  const statementsQuery = useQuery({
    queryKey: ["super-admin-settlement-statements", restaurantId],
    queryFn: () => apiRequest<SettlementStatement[]>(`/restaurants/${restaurantId}/settlement-statements`, { token }),
    enabled: token !== null,
  });

  return (
    <div className="border-t border-slate-100 pt-3">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Settlement statements</p>
      {statementsQuery.isSuccess && statementsQuery.data.length === 0 && <p className="text-xs text-slate-500">None yet.</p>}
      {statementsQuery.isSuccess && statementsQuery.data.length > 0 && (
        <ul className="space-y-2">
          {statementsQuery.data.map((statement) => (
            <li key={statement.id}>
              <button
                type="button"
                onClick={() => setExpandedStatementId(expandedStatementId === statement.id ? null : statement.id)}
                className="flex w-full items-center justify-between gap-4 rounded-md bg-white px-3 py-2 text-left ring-1 ring-slate-200"
              >
                <span className="text-xs text-slate-700">
                  {new Date(statement.periodStart).toLocaleDateString()} – {new Date(statement.periodEnd).toLocaleDateString()}
                </span>
                <span className="text-xs font-semibold text-slate-900">{formatMoney(statement.totalAmountMinor, statement.currency)}</span>
              </button>
              {expandedStatementId === statement.id && (
                <div className="mt-2">
                  <SettlementPaymentPanel token={token} restaurantId={restaurantId} statementId={statement.id} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SettlementPaymentPanel({ token, restaurantId, statementId }: { token: string | null; restaurantId: string; statementId: string }): ReactElement {
  const queryClient = useQueryClient();
  const balanceQuery = useQuery({
    queryKey: ["super-admin-settlement-balance", restaurantId, statementId],
    queryFn: () => apiRequest<SettlementBalance>(`/restaurants/${restaurantId}/settlement-statements/${statementId}/balance`, { token }),
    enabled: token !== null,
  });
  const paymentsQuery = useQuery({
    queryKey: ["super-admin-settlement-payments", restaurantId, statementId],
    queryFn: () => apiRequest<SettlementPayment[]>(`/restaurants/${restaurantId}/settlement-statements/${statementId}/payments`, { token }),
    enabled: token !== null,
  });

  const [form, setForm] = useState({ amountMinor: "", currency: "PKR", reference: "" });
  const recordMutation = useMutation({
    mutationFn: () =>
      apiRequest<SettlementPayment>(`/restaurants/${restaurantId}/settlement-statements/${statementId}/payments`, {
        method: "POST",
        body: { amountMinor: form.amountMinor, currency: form.currency, reference: form.reference || undefined },
        token,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["super-admin-settlement-balance", restaurantId, statementId] });
      void queryClient.invalidateQueries({ queryKey: ["super-admin-settlement-payments", restaurantId, statementId] });
      setForm({ amountMinor: "", currency: "PKR", reference: "" });
    },
  });

  return (
    <div className="space-y-2 rounded-md bg-white p-3 ring-1 ring-slate-200">
      {balanceQuery.isSuccess && (
        <p className="text-xs text-slate-600">
          Paid {formatMoney(balanceQuery.data.paidAmountMinor, balanceQuery.data.currency)} of {formatMoney(balanceQuery.data.totalAmountMinor, balanceQuery.data.currency)} · Remaining{" "}
          {formatMoney(balanceQuery.data.remainingAmountMinor, balanceQuery.data.currency)}
        </p>
      )}
      {paymentsQuery.isSuccess && paymentsQuery.data.length > 0 && (
        <ul className="space-y-1 text-xs text-slate-500">
          {paymentsQuery.data.map((p) => (
            <li key={p.id}>
              {new Date(p.createdAt).toLocaleString()} — {formatMoney(p.amountMinor, p.currency)}
              {p.reference ? ` (${p.reference})` : ""}
            </li>
          ))}
        </ul>
      )}
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          recordMutation.mutate();
        }}
        className="flex flex-wrap items-end gap-2"
      >
        <label className="space-y-1">
          <span className="block text-xs font-medium text-slate-700">Amount</span>
          <input value={form.amountMinor} onChange={(e) => setForm({ ...form, amountMinor: e.target.value })} type="number" required className={`${inputClass} w-28`} />
        </label>
        <label className="space-y-1">
          <span className="block text-xs font-medium text-slate-700">Currency</span>
          <input value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })} required className={`${inputClass} w-20`} />
        </label>
        <label className="space-y-1">
          <span className="block text-xs font-medium text-slate-700">Reference</span>
          <input value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} className={`${inputClass} w-32`} />
        </label>
        <button type="submit" disabled={recordMutation.isPending} className={secondaryButtonClass}>
          {recordMutation.isPending ? "Recording…" : "Record payment"}
        </button>
      </form>
      <ErrorNote error={recordMutation.error} />
    </div>
  );
}

function AuditLogSection({ token, restaurantId }: { token: string | null; restaurantId: string }): ReactElement {
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [loaded, setLoaded] = useState<AuditLog[]>([]);

  const query = useQuery({
    queryKey: ["super-admin-audit-logs", restaurantId, cursor],
    queryFn: () => {
      const params = new URLSearchParams({ limit: "15" });
      if (cursor) params.set("cursor", cursor);
      return apiRequest<AuditLogPage>(`/restaurants/${restaurantId}/audit-logs?${params.toString()}`, { token });
    },
    enabled: token !== null,
  });

  const entries = query.isSuccess
    ? (() => {
        const seen = new Set(loaded.map((e) => e.id));
        return [...loaded, ...query.data.items.filter((e) => !seen.has(e.id))];
      })()
    : loaded;

  function loadMore(): void {
    if (query.data?.nextCursor) {
      setLoaded(entries);
      setCursor(query.data.nextCursor);
    }
  }

  return (
    <div className="border-t border-slate-100 pt-3">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Audit log</p>
      {query.isSuccess && entries.length === 0 && <p className="text-xs text-slate-500">No audit entries yet.</p>}
      {entries.length > 0 && (
        <ul className="space-y-1 text-xs text-slate-600">
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-center justify-between gap-2">
              <span>
                {entry.action}
                {entry.targetType ? ` · ${entry.targetType}` : ""}
              </span>
              <span className="flex items-center gap-2 text-slate-400">
                {new Date(entry.createdAt).toLocaleString()}
                {entry.actingAsSuperAdmin && <span className="rounded-full bg-brand-amber/15 px-2 py-0.5 text-[10px] font-semibold text-brand-amber">Super Admin action</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {query.data?.nextCursor && (
        <button type="button" onClick={loadMore} disabled={query.isFetching} className={`${secondaryButtonClass} mt-2`}>
          {query.isFetching ? "Loading…" : "Load more"}
        </button>
      )}
    </div>
  );
}
