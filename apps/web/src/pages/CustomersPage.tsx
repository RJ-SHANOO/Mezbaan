import { useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  Customer,
  CustomerExport,
  CustomerPage,
  LoyaltyBalance,
  LoyaltyLedgerEntry,
  LoyaltyLedgerEntryPage,
  LoyaltySettings,
  Order,
  OrderPage,
} from "@mezbaan/contracts";
import { apiRequest, ApiError } from "../lib/api-client.js";
import { posApiRequest } from "../lib/pos-api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { AppShell } from "../components/AppShell.js";
import { Card } from "../components/Card.js";

const inputClass = "rounded-lg border border-slate-300 px-2 py-1.5 text-xs focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple";
const primaryButtonClass = "rounded-lg bg-brand-purple px-3 py-1.5 text-xs font-medium text-white transition hover:bg-brand-purple-dark disabled:opacity-50";
const secondaryButtonClass = "rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-brand-purple hover:text-brand-purple disabled:opacity-50";
const dangerButtonClass = "rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-brand-red hover:text-brand-red disabled:opacity-50";

function ErrorNote({ error }: { error: unknown }): ReactElement | null {
  if (!error) return null;
  return <p className="mt-2 text-xs text-brand-red">{error instanceof ApiError ? error.message : "Something went wrong."}</p>;
}

/**
 * Customer records and the loyalty program, gated by customers.manage
 * (api-admin) for the record/settings side; balance, ledger and redemption
 * live in api-pos (pos.sell, same tier as a POS till reading them), so this
 * screen reaches both the way OrdersPage already does for orders/billing.
 */
export function CustomersPage(): ReactElement {
  const session = useAuthStore((state) => state.session);
  const token = session?.accessToken ?? null;

  return (
    <AppShell title="Customers">
      <div className="mb-6">
        <LoyaltySettingsCard token={token} />
      </div>
      <CustomerListSection token={token} />
    </AppShell>
  );
}

function LoyaltySettingsCard({ token }: { token: string | null }): ReactElement {
  const queryClient = useQueryClient();
  const settingsQuery = useQuery({
    queryKey: ["loyalty-settings"],
    queryFn: () => apiRequest<LoyaltySettings>("/loyalty-settings", { token }),
    enabled: token !== null,
  });

  const [form, setForm] = useState({ isEnabled: false, earnRateMinorPerPoint: "", redemptionValueMinorPerPoint: "" });
  const [editing, setEditing] = useState(false);

  function startEditing(): void {
    if (settingsQuery.data) {
      setForm({
        isEnabled: settingsQuery.data.isEnabled,
        earnRateMinorPerPoint: settingsQuery.data.earnRateMinorPerPoint,
        redemptionValueMinorPerPoint: settingsQuery.data.redemptionValueMinorPerPoint,
      });
    }
    setEditing(true);
  }

  const saveMutation = useMutation({
    mutationFn: () => apiRequest<LoyaltySettings>("/loyalty-settings", { method: "PATCH", body: form, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["loyalty-settings"] });
      setEditing(false);
    },
  });

  return (
    <Card title="Loyalty program">
      {settingsQuery.isLoading && <p className="text-sm text-slate-500">Loading…</p>}
      {settingsQuery.isError && <p className="text-sm text-brand-red">Couldn't load loyalty settings.</p>}
      {settingsQuery.isSuccess && !editing && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <dt className="text-xs font-medium text-slate-500">Status</dt>
              <dd className="text-sm text-slate-900">{settingsQuery.data.isEnabled ? "Enabled" : "Disabled"}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Earn rate</dt>
              <dd className="text-sm text-slate-900">1 point per {settingsQuery.data.earnRateMinorPerPoint} minor units spent</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Redemption value</dt>
              <dd className="text-sm text-slate-900">{settingsQuery.data.redemptionValueMinorPerPoint} minor units per point</dd>
            </div>
          </dl>
          <button type="button" onClick={startEditing} className={secondaryButtonClass}>
            Edit
          </button>
        </div>
      )}
      {editing && (
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
          className="flex flex-wrap items-end gap-3"
        >
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
            <input type="checkbox" checked={form.isEnabled} onChange={(e) => setForm({ ...form, isEnabled: e.target.checked })} />
            Enabled
          </label>
          <label className="space-y-1">
            <span className="block text-xs font-medium text-slate-700">Earn rate (minor units per point)</span>
            <input
              value={form.earnRateMinorPerPoint}
              onChange={(e) => setForm({ ...form, earnRateMinorPerPoint: e.target.value })}
              type="number"
              className={`${inputClass} w-32`}
            />
          </label>
          <label className="space-y-1">
            <span className="block text-xs font-medium text-slate-700">Redemption value (minor units per point)</span>
            <input
              value={form.redemptionValueMinorPerPoint}
              onChange={(e) => setForm({ ...form, redemptionValueMinorPerPoint: e.target.value })}
              type="number"
              className={`${inputClass} w-32`}
            />
          </label>
          <button type="submit" disabled={saveMutation.isPending} className={primaryButtonClass}>
            {saveMutation.isPending ? "Saving…" : "Save"}
          </button>
          <button type="button" onClick={() => setEditing(false)} className={secondaryButtonClass}>
            Cancel
          </button>
        </form>
      )}
      <ErrorNote error={saveMutation.error} />
    </Card>
  );
}

function CustomerListSection({ token }: { token: string | null }): ReactElement {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [loaded, setLoaded] = useState<Customer[]>([]);
  const [expandedCustomerId, setExpandedCustomerId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [addForm, setAddForm] = useState({ name: "", phone: "", email: "" });

  function resetAndSearch(nextSearch: string): void {
    setSearch(nextSearch);
    setCursor(undefined);
    setLoaded([]);
    setExpandedCustomerId(null);
  }

  const query = useQuery({
    queryKey: ["customers", search, cursor],
    queryFn: () => {
      const params = new URLSearchParams({ limit: "20" });
      if (search) params.set("search", search);
      if (cursor) params.set("cursor", cursor);
      return apiRequest<CustomerPage>(`/customers?${params.toString()}`, { token });
    },
    enabled: token !== null,
  });

  const customers = query.isSuccess
    ? (() => {
        const seen = new Set(loaded.map((c) => c.id));
        return [...loaded, ...query.data.items.filter((c) => !seen.has(c.id))];
      })()
    : loaded;

  function loadMore(): void {
    if (query.data?.nextCursor) {
      setLoaded(customers);
      setCursor(query.data.nextCursor);
    }
  }

  const addMutation = useMutation({
    mutationFn: () =>
      apiRequest<Customer>("/customers", {
        method: "POST",
        body: { name: addForm.name, phone: addForm.phone || undefined, email: addForm.email || undefined },
        token,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["customers"] });
      setAddForm({ name: "", phone: "", email: "" });
      setShowAddForm(false);
    },
  });

  return (
    <Card title="Customers">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <input
          value={search}
          onChange={(e) => resetAndSearch(e.target.value)}
          placeholder="Search by name or phone…"
          className={`${inputClass} w-64`}
        />
        <button type="button" onClick={() => setShowAddForm(!showAddForm)} className={secondaryButtonClass}>
          {showAddForm ? "Cancel" : "Add customer"}
        </button>
      </div>

      {showAddForm && (
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            addMutation.mutate();
          }}
          className="mb-4 flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3"
        >
          <label className="space-y-1">
            <span className="block text-xs font-medium text-slate-700">Name</span>
            <input value={addForm.name} onChange={(e) => setAddForm({ ...addForm, name: e.target.value })} required className={inputClass} />
          </label>
          <label className="space-y-1">
            <span className="block text-xs font-medium text-slate-700">Phone</span>
            <input value={addForm.phone} onChange={(e) => setAddForm({ ...addForm, phone: e.target.value })} className={inputClass} />
          </label>
          <label className="space-y-1">
            <span className="block text-xs font-medium text-slate-700">Email</span>
            <input value={addForm.email} onChange={(e) => setAddForm({ ...addForm, email: e.target.value })} type="email" className={inputClass} />
          </label>
          <button type="submit" disabled={addMutation.isPending} className={primaryButtonClass}>
            {addMutation.isPending ? "Adding…" : "Add"}
          </button>
          <ErrorNote error={addMutation.error} />
        </form>
      )}

      {query.isLoading && customers.length === 0 && <p className="text-sm text-slate-500">Loading customers…</p>}
      {query.isError && <p className="text-sm text-brand-red">Couldn't load customers.</p>}
      {query.isSuccess && customers.length === 0 && <p className="text-sm text-slate-500">No customers match this search.</p>}

      {customers.length > 0 && (
        <ul className="-my-3 divide-y divide-slate-100">
          {customers.map((customer) => (
            <li key={customer.id} className="py-3">
              <button
                type="button"
                onClick={() => setExpandedCustomerId(expandedCustomerId === customer.id ? null : customer.id)}
                className="flex w-full items-center justify-between gap-4 text-left"
              >
                <div>
                  <p className="text-sm font-medium text-slate-900">
                    {customer.name}
                    {customer.isAnonymized && <span className="ml-2 text-xs font-normal text-slate-400">(anonymized)</span>}
                  </p>
                  <p className="text-xs text-slate-500">{[customer.phone, customer.email].filter(Boolean).join(" · ") || "No contact info"}</p>
                </div>
                {!customer.isActive && <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-500">Inactive</span>}
              </button>

              {expandedCustomerId === customer.id && (
                <div className="mt-3">
                  <CustomerDetailPanel token={token} customer={customer} />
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

function CustomerDetailPanel({ token, customer }: { token: string | null; customer: Customer }): ReactElement {
  const queryClient = useQueryClient();

  const [editForm, setEditForm] = useState({
    name: customer.name,
    phone: customer.phone ?? "",
    email: customer.email ?? "",
    notes: customer.notes ?? "",
    isActive: customer.isActive,
  });
  const updateMutation = useMutation({
    mutationFn: () =>
      apiRequest<Customer>(`/customers/${customer.id}`, {
        method: "PUT",
        body: {
          name: editForm.name,
          phone: editForm.phone || null,
          email: editForm.email || null,
          notes: editForm.notes || null,
          isActive: editForm.isActive,
        },
        token,
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["customers"] }),
  });

  const [confirmingAnonymize, setConfirmingAnonymize] = useState(false);
  const anonymizeMutation = useMutation({
    mutationFn: () => apiRequest<Customer>(`/customers/${customer.id}/anonymize`, { method: "POST", token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["customers"] });
      setConfirmingAnonymize(false);
    },
  });

  const [exportData, setExportData] = useState<CustomerExport | null>(null);
  const exportMutation = useMutation({
    mutationFn: () => apiRequest<CustomerExport>(`/customers/${customer.id}/export`, { token }),
    onSuccess: (data) => setExportData(data),
  });

  const ordersQuery = useQuery({
    queryKey: ["customer-orders", customer.id],
    queryFn: () => apiRequest<OrderPage>(`/customers/${customer.id}/orders?limit=10`, { token }),
    enabled: token !== null,
  });

  const balanceQuery = useQuery({
    queryKey: ["customer-loyalty-balance", customer.id],
    queryFn: () => posApiRequest<LoyaltyBalance>(`/customers/${customer.id}/loyalty/balance`, { token }),
    enabled: token !== null && !customer.isAnonymized,
  });
  const ledgerQuery = useQuery({
    queryKey: ["customer-loyalty-ledger", customer.id],
    queryFn: () => posApiRequest<LoyaltyLedgerEntryPage>(`/customers/${customer.id}/loyalty/ledger?limit=10`, { token }),
    enabled: token !== null && !customer.isAnonymized,
  });
  const [redeemPoints, setRedeemPoints] = useState("");
  const redeemMutation = useMutation({
    mutationFn: () => posApiRequest<LoyaltyLedgerEntry>(`/customers/${customer.id}/loyalty/redeem`, { method: "POST", body: { points: redeemPoints }, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["customer-loyalty-balance", customer.id] });
      void queryClient.invalidateQueries({ queryKey: ["customer-loyalty-ledger", customer.id] });
      setRedeemPoints("");
    },
  });

  return (
    <div className="space-y-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
      {customer.isAnonymized ? (
        <p className="text-xs text-slate-400">This customer's profile has been anonymized following a data-deletion request; their order and loyalty history stays intact.</p>
      ) : (
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            updateMutation.mutate();
          }}
          className="flex flex-wrap items-end gap-2"
        >
          <label className="space-y-1">
            <span className="block text-xs font-medium text-slate-700">Name</span>
            <input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} required className={inputClass} />
          </label>
          <label className="space-y-1">
            <span className="block text-xs font-medium text-slate-700">Phone</span>
            <input value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} className={inputClass} />
          </label>
          <label className="space-y-1">
            <span className="block text-xs font-medium text-slate-700">Email</span>
            <input value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} type="email" className={inputClass} />
          </label>
          <label className="space-y-1">
            <span className="block text-xs font-medium text-slate-700">Notes</span>
            <input value={editForm.notes} onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })} className={`${inputClass} w-40`} />
          </label>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
            <input type="checkbox" checked={editForm.isActive} onChange={(e) => setEditForm({ ...editForm, isActive: e.target.checked })} />
            Active
          </label>
          <button type="submit" disabled={updateMutation.isPending} className={primaryButtonClass}>
            {updateMutation.isPending ? "Saving…" : "Save"}
          </button>
        </form>
      )}
      <ErrorNote error={updateMutation.error} />

      <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
        <button type="button" onClick={() => exportMutation.mutate()} disabled={exportMutation.isPending} className={secondaryButtonClass}>
          {exportMutation.isPending ? "Exporting…" : "Export data"}
        </button>
        {!customer.isAnonymized &&
          (confirmingAnonymize ? (
            <>
              <span className="text-xs text-slate-500">Anonymize this customer's profile? This can't be undone.</span>
              <button type="button" onClick={() => anonymizeMutation.mutate()} disabled={anonymizeMutation.isPending} className={dangerButtonClass}>
                {anonymizeMutation.isPending ? "Anonymizing…" : "Confirm anonymize"}
              </button>
              <button type="button" onClick={() => setConfirmingAnonymize(false)} className={secondaryButtonClass}>
                Cancel
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setConfirmingAnonymize(true)} className={dangerButtonClass}>
              Anonymize
            </button>
          ))}
      </div>
      <ErrorNote error={exportMutation.error ?? anonymizeMutation.error} />

      {exportData && (
        <div className="rounded-md bg-white p-3 ring-1 ring-slate-200">
          <div className="mb-1 flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Exported data (as of {new Date(exportData.exportedAt).toLocaleString()})</p>
            <button type="button" onClick={() => void navigator.clipboard.writeText(JSON.stringify(exportData, null, 2))} className={secondaryButtonClass}>
              Copy JSON
            </button>
          </div>
          <pre className="max-h-64 overflow-auto rounded bg-slate-900 p-3 text-[11px] text-slate-100">{JSON.stringify(exportData, null, 2)}</pre>
        </div>
      )}

      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Order history</p>
        {ordersQuery.isSuccess && ordersQuery.data.items.length === 0 && <p className="text-xs text-slate-500">No orders yet.</p>}
        {ordersQuery.isSuccess && ordersQuery.data.items.length > 0 && (
          <ul className="space-y-1 text-xs text-slate-600">
            {ordersQuery.data.items.map((o: Order) => (
              <li key={o.id} className="flex justify-between">
                <span>
                  {o.orderType.replace(/_/g, " ")} · {new Date(o.createdAt).toLocaleString()}
                </span>
                <span className="text-slate-500">{o.status}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {!customer.isAnonymized && (
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Loyalty</p>
          {balanceQuery.isSuccess && <p className="text-xs text-slate-700">Balance: {balanceQuery.data.points} points</p>}
          {ledgerQuery.isSuccess && ledgerQuery.data.items.length > 0 && (
            <ul className="mt-1 space-y-1 text-xs text-slate-600">
              {ledgerQuery.data.items.map((entry) => (
                <li key={entry.id} className="flex justify-between">
                  <span>
                    {entry.entryType} {entry.note ? `— ${entry.note}` : ""} ({new Date(entry.createdAt).toLocaleString()})
                  </span>
                  <span>{entry.points} pts</span>
                </li>
              ))}
            </ul>
          )}
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              redeemMutation.mutate();
            }}
            className="mt-2 flex items-end gap-2"
          >
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Redeem points</span>
              <input value={redeemPoints} onChange={(e) => setRedeemPoints(e.target.value)} type="number" min="1" required className={`${inputClass} w-28`} />
            </label>
            <button type="submit" disabled={redeemMutation.isPending} className={secondaryButtonClass}>
              {redeemMutation.isPending ? "Redeeming…" : "Redeem"}
            </button>
          </form>
          <ErrorNote error={redeemMutation.error} />
        </div>
      )}
    </div>
  );
}
