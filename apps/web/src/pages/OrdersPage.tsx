import { useMemo, useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  Branch,
  DiscountReasonCode,
  Invoice,
  Order,
  OrderItem,
  OrderPage,
  OrderStatus,
  OrderStatusHistoryEntry,
  OrderStatusSummary,
  Payment,
  Product,
  ProductVariant,
  Refund,
  RefundBalance,
  RefundReasonCode,
  User,
  VoidReasonCode,
} from "@mezbaan/contracts";
import { apiRequest, ApiError } from "../lib/api-client.js";
import { posApiRequest } from "../lib/pos-api-client.js";
import { reportsApiRequest } from "../lib/reports-api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { formatMoney } from "../lib/format-money.js";
import { AppShell } from "../components/AppShell.js";
import { Card } from "../components/Card.js";
import { StatCard } from "../components/StatCard.js";
import { ManagerPinApproval } from "../components/ManagerPinApproval.js";
import { CheckCircleIcon, ClockIcon, DashboardIcon, PauseCircleIcon } from "../components/icons.js";

const inputClass = "rounded-lg border border-slate-300 px-2 py-1.5 text-xs focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple";
const primaryButtonClass = "rounded-lg bg-brand-purple px-3 py-1.5 text-xs font-medium text-white transition hover:bg-brand-purple-dark disabled:opacity-50";
const secondaryButtonClass = "rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-brand-purple hover:text-brand-purple disabled:opacity-50";
const dangerButtonClass = "rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-brand-red hover:text-brand-red disabled:opacity-50";

function ErrorNote({ error }: { error: unknown }): ReactElement | null {
  if (!error) return null;
  return <p className="mt-2 text-xs text-brand-red">{error instanceof ApiError ? error.message : "Something went wrong."}</p>;
}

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

const ORDER_STATUS_TONE: Record<OrderStatus, string> = {
  open: "bg-brand-blue/10 text-brand-blue",
  held: "bg-brand-amber/15 text-brand-amber",
  closed: "bg-brand-green/10 text-brand-green",
  cancelled: "bg-slate-100 text-slate-500",
};

/**
 * The orders screen: a daily status summary (reads `/reports/order-status-summary`,
 * so a slow or broken reports process delays this section without ever blocking a
 * real sale), plus a real order list and detail view for oversight — viewing items,
 * applying/removing discounts, voiding items and issuing refunds after the fact.
 * This is back-office oversight, not the POS itself: a new sale, firing to the
 * kitchen and checkout still only happen on the real POS terminal.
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

          <div className="mt-6">
            <OrderListSection token={token} branchId={activeBranchId} />
          </div>
        </>
      )}
    </AppShell>
  );
}

const STATUS_FILTER_OPTIONS: Array<{ value: OrderStatus | ""; label: string }> = [
  { value: "", label: "All statuses" },
  { value: "open", label: "Open" },
  { value: "held", label: "Held" },
  { value: "closed", label: "Closed" },
  { value: "cancelled", label: "Cancelled" },
];

function OrderListSection({ token, branchId }: { token: string | null; branchId: string }): ReactElement {
  const [statusFilter, setStatusFilter] = useState<OrderStatus | "">("");
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [loaded, setLoaded] = useState<Order[]>([]);
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);

  function resetAndFilter(nextStatus: OrderStatus | ""): void {
    setStatusFilter(nextStatus);
    setCursor(undefined);
    setLoaded([]);
    setExpandedOrderId(null);
  }

  const query = useQuery({
    queryKey: ["orders", branchId, statusFilter, cursor],
    queryFn: () => {
      const params = new URLSearchParams({ branchId, limit: "20" });
      if (statusFilter) params.set("status", statusFilter);
      if (cursor) params.set("cursor", cursor);
      return posApiRequest<OrderPage>(`/orders?${params.toString()}`, { token });
    },
    enabled: token !== null,
  });

  const orders = useMemo(() => {
    if (!query.isSuccess) return loaded;
    // merge the freshest page in without duplicating a row already loaded
    const seen = new Set(loaded.map((o) => o.id));
    const fresh = query.data.items.filter((o) => !seen.has(o.id));
    return [...loaded, ...fresh];
  }, [query.isSuccess, query.data, loaded]);

  function loadMore(): void {
    if (query.data?.nextCursor) {
      setLoaded(orders);
      setCursor(query.data.nextCursor);
    }
  }

  return (
    <Card title="All orders">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {STATUS_FILTER_OPTIONS.map((opt) => (
          <button
            key={opt.value || "all"}
            type="button"
            onClick={() => resetAndFilter(opt.value)}
            className={`rounded-full px-3 py-1 text-xs font-medium transition ${
              statusFilter === opt.value ? "bg-brand-purple text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {query.isLoading && orders.length === 0 && <p className="text-sm text-slate-500">Loading orders…</p>}
      {query.isError && <p className="text-sm text-brand-red">Couldn't load orders.</p>}
      {query.isSuccess && orders.length === 0 && <p className="text-sm text-slate-500">No orders match this filter.</p>}

      {orders.length > 0 && (
        <ul className="-my-3 divide-y divide-slate-100">
          {orders.map((order) => (
            <li key={order.id} className="py-3">
              <button
                type="button"
                onClick={() => setExpandedOrderId(expandedOrderId === order.id ? null : order.id)}
                className="flex w-full items-center justify-between gap-4 text-left"
              >
                <div>
                  <p className="text-sm font-medium text-slate-900">
                    {order.orderType.replace(/_/g, " ")} · {new Date(order.createdAt).toLocaleString()}
                  </p>
                  <p className="text-xs text-slate-500">
                    {order.discountReasonCode ? `Discount applied (${order.discountReasonCode})` : "No discount"}
                  </p>
                </div>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${ORDER_STATUS_TONE[order.status]}`}>{order.status}</span>
              </button>

              {expandedOrderId === order.id && (
                <div className="mt-3">
                  <OrderDetailPanel token={token} order={order} />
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

function OrderDetailPanel({ token, order }: { token: string | null; order: Order }): ReactElement {
  const queryClient = useQueryClient();

  const itemsQuery = useQuery({
    queryKey: ["order-items", order.id],
    queryFn: () => posApiRequest<OrderItem[]>(`/orders/${order.id}/items`, { token }),
    enabled: token !== null,
  });
  const historyQuery = useQuery({
    queryKey: ["order-status-history", order.id],
    queryFn: () => posApiRequest<OrderStatusHistoryEntry[]>(`/orders/${order.id}/status-history`, { token }),
    enabled: token !== null,
  });
  const invoicesQuery = useQuery({
    queryKey: ["order-invoices", order.id],
    queryFn: () => posApiRequest<Invoice[]>(`/orders/${order.id}/invoices`, { token }),
    enabled: token !== null,
  });
  const productsQuery = useQuery({
    queryKey: ["products", ""],
    queryFn: () => apiRequest<Product[]>("/products", { token }),
    enabled: token !== null,
  });
  const discountReasonCodesQuery = useQuery({
    queryKey: ["discount-reason-codes"],
    queryFn: () => apiRequest<DiscountReasonCode[]>("/discount-reason-codes", { token }),
    enabled: token !== null,
  });
  const usersQuery = useQuery({
    queryKey: ["users"],
    queryFn: () => apiRequest<User[]>("/users", { token }),
    enabled: token !== null,
  });

  const productsById = useMemo(() => new Map((productsQuery.data ?? []).map((p) => [p.id, p])), [productsQuery.data]);

  const [billDiscountNeedsApproval, setBillDiscountNeedsApproval] = useState(false);
  const [billDiscountForm, setBillDiscountForm] = useState({ mode: "percent" as "percent" | "amount", value: "", reasonCode: "" });

  const applyBillDiscountMutation = useMutation({
    mutationFn: (managerFields?: { managerUserId: string; managerPin: string }) =>
      posApiRequest(`/orders/${order.id}/discount`, {
        method: "POST",
        body: {
          percentBasisPoints: billDiscountForm.mode === "percent" ? Math.round(Number(billDiscountForm.value) * 100) : undefined,
          amountMinor: billDiscountForm.mode === "amount" ? billDiscountForm.value : undefined,
          reasonCode: billDiscountForm.reasonCode,
          ...managerFields,
        },
        token,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      setBillDiscountNeedsApproval(false);
      setBillDiscountForm({ mode: "percent", value: "", reasonCode: "" });
    },
    onError: (error: unknown) => {
      if (error instanceof ApiError && error.statusCode === 400) setBillDiscountNeedsApproval(true);
    },
  });

  const removeBillDiscountMutation = useMutation({
    mutationFn: () => posApiRequest(`/orders/${order.id}/discount`, { method: "DELETE", token }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["orders"] }),
  });

  return (
    <div className="space-y-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Bill-level discount</p>
        {order.discountReasonCode ? (
          <div className="flex items-center justify-between rounded-md bg-white px-3 py-2 ring-1 ring-slate-200">
            <span className="text-xs text-slate-700">
              {order.discountPercentBasisPoints ? `${order.discountPercentBasisPoints / 100}%` : formatMoney(order.discountAmountMinor ?? "0", order.currency)} ·{" "}
              {order.discountReasonCode}
            </span>
            <button type="button" onClick={() => removeBillDiscountMutation.mutate()} disabled={removeBillDiscountMutation.isPending} className={dangerButtonClass}>
              Remove
            </button>
          </div>
        ) : null}
        <ErrorNote error={removeBillDiscountMutation.error} />
        {!order.discountReasonCode && (
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              applyBillDiscountMutation.mutate(undefined);
            }}
            className="flex flex-wrap items-end gap-2"
          >
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Type</span>
              <select
                value={billDiscountForm.mode}
                onChange={(e) => setBillDiscountForm({ ...billDiscountForm, mode: e.target.value as "percent" | "amount" })}
                className={inputClass}
              >
                <option value="percent">Percent</option>
                <option value="amount">Amount (minor units)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">{billDiscountForm.mode === "percent" ? "Percent" : "Amount"}</span>
              <input
                value={billDiscountForm.value}
                onChange={(e) => setBillDiscountForm({ ...billDiscountForm, value: e.target.value })}
                type="number"
                step="any"
                required
                className={`${inputClass} w-24`}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Reason</span>
              <select
                value={billDiscountForm.reasonCode}
                onChange={(e) => setBillDiscountForm({ ...billDiscountForm, reasonCode: e.target.value })}
                required
                className={inputClass}
              >
                <option value="">Select…</option>
                {(discountReasonCodesQuery.data ?? []).map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" disabled={applyBillDiscountMutation.isPending} className={primaryButtonClass}>
              {applyBillDiscountMutation.isPending ? "Applying…" : "Apply discount"}
            </button>
          </form>
        )}
        {!billDiscountNeedsApproval && <ErrorNote error={applyBillDiscountMutation.error} />}
        {billDiscountNeedsApproval && (
          <div className="mt-2">
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Exceeds own-authority limit — manager approval required</p>
            <ManagerPinApproval
              users={usersQuery.data ?? []}
              pending={applyBillDiscountMutation.isPending}
              error={applyBillDiscountMutation.error instanceof ApiError ? applyBillDiscountMutation.error.message : null}
              onApprove={(managerUserId, managerPin) => applyBillDiscountMutation.mutate({ managerUserId, managerPin })}
            />
          </div>
        )}
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Items</p>
        {itemsQuery.isLoading && <p className="text-xs text-slate-500">Loading items…</p>}
        {itemsQuery.isSuccess && itemsQuery.data.length === 0 && <p className="text-xs text-slate-500">No items on this order.</p>}
        {itemsQuery.isSuccess && itemsQuery.data.length > 0 && (
          <ul className="space-y-2">
            {itemsQuery.data.map((item) => (
              <OrderItemRow
                key={item.id}
                token={token}
                orderId={order.id}
                item={item}
                product={item.productId ? productsById.get(item.productId) : undefined}
                users={usersQuery.data ?? []}
              />
            ))}
          </ul>
        )}
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Status history</p>
        {historyQuery.isSuccess && historyQuery.data.length === 0 && <p className="text-xs text-slate-500">No status changes recorded.</p>}
        {historyQuery.isSuccess && historyQuery.data.length > 0 && (
          <ul className="space-y-1 text-xs text-slate-600">
            {historyQuery.data.map((entry) => (
              <li key={entry.id}>
                {new Date(entry.createdAt).toLocaleString()}: {entry.fromStatus ?? "—"} → {entry.toStatus}
                {entry.reason ? ` (${entry.reason})` : ""}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Invoices &amp; payments</p>
        {invoicesQuery.isSuccess && invoicesQuery.data.length === 0 && <p className="text-xs text-slate-500">This order hasn't been invoiced yet.</p>}
        {invoicesQuery.isSuccess && invoicesQuery.data.length > 0 && (
          <div className="space-y-3">
            {invoicesQuery.data.map((invoice) => (
              <InvoiceCard key={invoice.id} token={token} invoice={invoice} users={usersQuery.data ?? []} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function OrderItemRow({
  token,
  orderId,
  item,
  product,
  users,
}: {
  token: string | null;
  orderId: string;
  item: OrderItem;
  product: Product | undefined;
  users: User[];
}): ReactElement {
  const queryClient = useQueryClient();

  const variantsQuery = useQuery({
    queryKey: ["product-variants", item.productId],
    // enabled guards productId/variantId both being present; the ! assertions below reflect that.
    queryFn: () => apiRequest<ProductVariant[]>(`/products/${item.productId!}/variants`, { token }),
    enabled: token !== null && item.productId !== null && item.variantId !== null,
  });
  const variant = (variantsQuery.data ?? []).find((v) => v.id === item.variantId);

  const voidReasonCodesQuery = useQuery({
    queryKey: ["void-reason-codes"],
    queryFn: () => apiRequest<VoidReasonCode[]>("/void-reason-codes", { token }),
    enabled: token !== null,
  });

  const [showVoidForm, setShowVoidForm] = useState(false);
  const [voidNeedsApproval, setVoidNeedsApproval] = useState(false);
  const [voidForm, setVoidForm] = useState({ reasonCode: "", stockDisposition: "return_to_stock" as "return_to_stock" | "wastage" });

  const voidMutation = useMutation({
    mutationFn: (managerFields?: { managerUserId: string; managerPin: string }) =>
      posApiRequest(`/orders/${orderId}/items/${item.id}/void`, {
        method: "POST",
        body: {
          reasonCode: voidForm.reasonCode,
          stockDisposition: item.firedAt ? voidForm.stockDisposition : undefined,
          ...managerFields,
        },
        token,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["order-items", orderId] });
      setShowVoidForm(false);
      setVoidNeedsApproval(false);
    },
    onError: (error: unknown) => {
      if (error instanceof ApiError && error.statusCode === 400) setVoidNeedsApproval(true);
    },
  });

  const displayName = product ? `${product.name}${variant ? ` (${variant.name})` : ""}` : (item.productId ?? item.variantId ?? "item");

  return (
    <li className="rounded-md bg-white p-3 ring-1 ring-slate-200">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-900">
            {item.quantity} × {displayName}
            {item.modifiers.length > 0 && <span className="text-slate-400"> (+{item.modifiers.length} modifier{item.modifiers.length > 1 ? "s" : ""})</span>}
          </p>
          <p className="text-xs text-slate-500">
            {formatMoney(item.unitPriceMinor, item.currency)}
            {item.voidedAt && <span className="ml-2 font-semibold text-brand-red">VOIDED ({item.voidReasonCode})</span>}
            {!item.voidedAt && item.discountReasonCode && <span className="ml-2 text-brand-amber">discounted ({item.discountReasonCode})</span>}
          </p>
        </div>
        {!item.voidedAt && (
          <button type="button" onClick={() => setShowVoidForm(!showVoidForm)} className={dangerButtonClass}>
            {showVoidForm ? "Cancel" : "Void"}
          </button>
        )}
      </div>

      {showVoidForm && (
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            voidMutation.mutate(undefined);
          }}
          className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3"
        >
          <label className="space-y-1">
            <span className="block text-xs font-medium text-slate-700">Reason</span>
            <select value={voidForm.reasonCode} onChange={(e) => setVoidForm({ ...voidForm, reasonCode: e.target.value })} required className={inputClass}>
              <option value="">Select…</option>
              {(voidReasonCodesQuery.data ?? []).map((r) => (
                <option key={r.code} value={r.code}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          {item.firedAt && (
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Stock</span>
              <select
                value={voidForm.stockDisposition}
                onChange={(e) => setVoidForm({ ...voidForm, stockDisposition: e.target.value as "return_to_stock" | "wastage" })}
                className={inputClass}
              >
                <option value="return_to_stock">Return to stock</option>
                <option value="wastage">Wastage</option>
              </select>
            </label>
          )}
          <button type="submit" disabled={voidMutation.isPending} className={dangerButtonClass}>
            {voidMutation.isPending ? "Voiding…" : "Confirm void"}
          </button>
          {!voidNeedsApproval && <ErrorNote error={voidMutation.error} />}
          {voidNeedsApproval && (
            <div className="mt-2 w-full">
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Already fired — manager approval required</p>
              <ManagerPinApproval
                users={users}
                pending={voidMutation.isPending}
                error={voidMutation.error instanceof ApiError ? voidMutation.error.message : null}
                onApprove={(managerUserId, managerPin) => voidMutation.mutate({ managerUserId, managerPin })}
              />
            </div>
          )}
        </form>
      )}
    </li>
  );
}

function InvoiceCard({ token, invoice, users }: { token: string | null; invoice: Invoice; users: User[] }): ReactElement {
  const queryClient = useQueryClient();

  const paymentsQuery = useQuery({
    queryKey: ["invoice-payments", invoice.id],
    queryFn: () => posApiRequest<Payment[]>(`/invoices/${invoice.id}/payments`, { token }),
    enabled: token !== null,
  });
  const refundsQuery = useQuery({
    queryKey: ["invoice-refunds", invoice.id],
    queryFn: () => posApiRequest<Refund[]>(`/invoices/${invoice.id}/refunds`, { token }),
    enabled: token !== null,
  });
  const refundBalanceQuery = useQuery({
    queryKey: ["invoice-refund-balance", invoice.id],
    queryFn: () => posApiRequest<RefundBalance>(`/invoices/${invoice.id}/refund-balance`, { token }),
    enabled: token !== null,
  });
  const refundReasonCodesQuery = useQuery({
    queryKey: ["refund-reason-codes"],
    queryFn: () => apiRequest<RefundReasonCode[]>("/refund-reason-codes", { token }),
    enabled: token !== null,
  });

  const [showRefundForm, setShowRefundForm] = useState(false);
  const [refundForm, setRefundForm] = useState({ amountMinor: "", reasonCode: "" });

  const refundMutation = useMutation({
    mutationFn: (managerFields: { managerUserId: string; managerPin: string }) =>
      posApiRequest(`/invoices/${invoice.id}/refunds`, {
        method: "POST",
        body: { amountMinor: refundForm.amountMinor, reasonCode: refundForm.reasonCode, ...managerFields },
        token,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["invoice-refunds", invoice.id] });
      void queryClient.invalidateQueries({ queryKey: ["invoice-refund-balance", invoice.id] });
      setShowRefundForm(false);
      setRefundForm({ amountMinor: "", reasonCode: "" });
    },
  });

  const refundable = refundBalanceQuery.data ? BigInt(refundBalanceQuery.data.refundableMinor) > 0n : false;

  return (
    <div className="rounded-md bg-white p-3 ring-1 ring-slate-200">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-slate-900">
          Invoice {invoice.documentNumber} — {formatMoney(invoice.totalMinor, invoice.currency)}
        </p>
        {refundable && !showRefundForm && (
          <button type="button" onClick={() => setShowRefundForm(true)} className={dangerButtonClass}>
            Issue refund
          </button>
        )}
      </div>

      {paymentsQuery.isSuccess && (
        <ul className="mt-2 space-y-1 text-xs text-slate-600">
          {paymentsQuery.data.map((p) => (
            <li key={p.id}>
              {p.method}: {formatMoney(p.amountMinor, p.currency)} ({new Date(p.createdAt).toLocaleString()})
            </li>
          ))}
          {paymentsQuery.data.length === 0 && <li className="text-slate-400">No payments recorded yet.</li>}
        </ul>
      )}

      {refundsQuery.isSuccess && refundsQuery.data.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs text-brand-red">
          {refundsQuery.data.map((r) => (
            <li key={r.id}>
              Refunded {formatMoney(r.amountMinor, r.currency)} ({r.reasonCode}) — {new Date(r.createdAt).toLocaleString()}
            </li>
          ))}
        </ul>
      )}

      {refundBalanceQuery.isSuccess && (
        <p className="mt-2 text-xs text-slate-400">Refundable: {formatMoney(refundBalanceQuery.data.refundableMinor, invoice.currency)}</p>
      )}

      {showRefundForm && (
        <div className="mt-3 border-t border-slate-100 pt-3">
          <div className="mb-2 flex flex-wrap items-end gap-2">
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Amount (minor units)</span>
              <input
                value={refundForm.amountMinor}
                onChange={(e) => setRefundForm({ ...refundForm, amountMinor: e.target.value })}
                type="number"
                required
                className={`${inputClass} w-28`}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Reason</span>
              <select value={refundForm.reasonCode} onChange={(e) => setRefundForm({ ...refundForm, reasonCode: e.target.value })} required className={inputClass}>
                <option value="">Select…</option>
                {(refundReasonCodesQuery.data ?? []).map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Refunds always need manager approval</p>
          <ManagerPinApproval
            users={users}
            pending={refundMutation.isPending}
            error={refundMutation.error instanceof ApiError ? refundMutation.error.message : null}
            onApprove={(managerUserId, managerPin) => refundMutation.mutate({ managerUserId, managerPin })}
          />
        </div>
      )}
    </div>
  );
}
