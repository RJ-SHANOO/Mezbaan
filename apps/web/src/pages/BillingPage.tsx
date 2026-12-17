import { useState, type ReactElement } from "react";
import { useQuery } from "@tanstack/react-query";
import type { BillingPlan, SettlementBalance, SettlementPayment, SettlementStatement } from "@mezbaan/contracts";
import { apiRequest, ApiError } from "../lib/api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { formatMoney } from "../lib/format-money.js";
import { AppShell } from "../components/AppShell.js";
import { Card } from "../components/Card.js";

function ErrorNote({ error }: { error: unknown }): ReactElement | null {
  if (!error) return null;
  return <p className="mt-2 text-xs text-brand-red">{error instanceof ApiError ? error.message : "Something went wrong."}</p>;
}

const PLAN_TYPE_LABELS: Record<BillingPlan["planType"], string> = {
  commission_only: "Commission only",
  hybrid: "Fixed fee + commission",
};

/**
 * What this restaurant is billed, read-only. Section 5's super-admin-only
 * write split (BillingPlanController/SettlementStatementsController) means
 * this screen only ever reads — changing the plan or recording a settlement
 * payment both stay Super Admin actions, built with that screen (P3-39).
 */
export function BillingPage(): ReactElement {
  const session = useAuthStore((state) => state.session);
  const token = session?.accessToken ?? null;

  const planQuery = useQuery({
    queryKey: ["billing-plan"],
    queryFn: () => apiRequest<BillingPlan>("/billing-plan", { token }),
    enabled: token !== null,
  });

  const statementsQuery = useQuery({
    queryKey: ["settlement-statements"],
    queryFn: () => apiRequest<SettlementStatement[]>("/settlement-statements", { token }),
    enabled: token !== null,
  });

  const [expandedStatementId, setExpandedStatementId] = useState<string | null>(null);

  return (
    <AppShell title="Billing">
      <div className="mb-6">
        <Card title="Plan">
          {planQuery.isLoading && <p className="text-sm text-slate-500">Loading…</p>}
          {planQuery.isError && <p className="text-sm text-brand-red">Couldn't load the billing plan.</p>}
          {planQuery.isSuccess && (
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <dt className="text-xs font-medium text-slate-500">Plan type</dt>
                <dd className="text-sm text-slate-900">{PLAN_TYPE_LABELS[planQuery.data.planType]}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Fixed fee</dt>
                <dd className="text-sm text-slate-900">
                  {planQuery.data.fixedFeeMinor && planQuery.data.fixedFeeCurrency ? formatMoney(planQuery.data.fixedFeeMinor, planQuery.data.fixedFeeCurrency) : "—"}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Billing cycle</dt>
                <dd className="text-sm capitalize text-slate-900">{planQuery.data.billingCycle}</dd>
              </div>
            </dl>
          )}
        </Card>
      </div>

      <Card title="Settlement statements">
        {statementsQuery.isLoading && <p className="text-sm text-slate-500">Loading statements…</p>}
        {statementsQuery.isError && <p className="text-sm text-brand-red">Couldn't load settlement statements.</p>}
        {statementsQuery.isSuccess && statementsQuery.data.length === 0 && <p className="text-sm text-slate-500">No settlement statements yet.</p>}

        {statementsQuery.isSuccess && statementsQuery.data.length > 0 && (
          <ul className="-my-3 divide-y divide-slate-100">
            {statementsQuery.data.map((statement) => (
              <li key={statement.id} className="py-3">
                <button
                  type="button"
                  onClick={() => setExpandedStatementId(expandedStatementId === statement.id ? null : statement.id)}
                  className="flex w-full items-center justify-between gap-4 text-left"
                >
                  <div>
                    <p className="text-sm font-medium text-slate-900">
                      {new Date(statement.periodStart).toLocaleDateString()} – {new Date(statement.periodEnd).toLocaleDateString()}
                    </p>
                    <p className="text-xs text-slate-500">Created {new Date(statement.createdAt).toLocaleString()}</p>
                  </div>
                  <span className="text-sm font-semibold text-slate-900">{formatMoney(statement.totalAmountMinor, statement.currency)}</span>
                </button>

                {expandedStatementId === statement.id && (
                  <div className="mt-3">
                    <StatementDetailPanel token={token} statementId={statement.id} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </AppShell>
  );
}

function StatementDetailPanel({ token, statementId }: { token: string | null; statementId: string }): ReactElement {
  const balanceQuery = useQuery({
    queryKey: ["settlement-balance", statementId],
    queryFn: () => apiRequest<SettlementBalance>(`/settlement-statements/${statementId}/balance`, { token }),
    enabled: token !== null,
  });
  const paymentsQuery = useQuery({
    queryKey: ["settlement-payments", statementId],
    queryFn: () => apiRequest<SettlementPayment[]>(`/settlement-statements/${statementId}/payments`, { token }),
    enabled: token !== null,
  });

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
      {balanceQuery.isSuccess && (
        <dl className="grid grid-cols-3 gap-4 text-xs">
          <div>
            <dt className="text-slate-500">Total</dt>
            <dd className="font-medium text-slate-900">{formatMoney(balanceQuery.data.totalAmountMinor, balanceQuery.data.currency)}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Paid</dt>
            <dd className="font-medium text-brand-green">{formatMoney(balanceQuery.data.paidAmountMinor, balanceQuery.data.currency)}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Remaining</dt>
            <dd className="font-medium text-slate-900">{formatMoney(balanceQuery.data.remainingAmountMinor, balanceQuery.data.currency)}</dd>
          </div>
        </dl>
      )}
      <ErrorNote error={balanceQuery.error} />

      <div>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Payments recorded</p>
        {paymentsQuery.isSuccess && paymentsQuery.data.length === 0 && <p className="text-xs text-slate-500">No payments recorded yet.</p>}
        {paymentsQuery.isSuccess && paymentsQuery.data.length > 0 && (
          <ul className="space-y-1 text-xs text-slate-600">
            {paymentsQuery.data.map((p) => (
              <li key={p.id} className="flex justify-between">
                <span>
                  {new Date(p.createdAt).toLocaleString()}
                  {p.reference ? ` — ${p.reference}` : ""}
                </span>
                <span className="font-medium text-slate-900">{formatMoney(p.amountMinor, p.currency)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
