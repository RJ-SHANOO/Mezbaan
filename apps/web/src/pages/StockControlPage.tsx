import { Fragment, useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  Branch,
  InventoryItem,
  NegativeStockFlag,
  NegativeStockFlagPage,
  StockCount,
  StockCountSummaryPage,
  StockCountType,
  StorageLocation,
  User,
  WastageEntryPage,
  WastageLimitSettings,
  WastageReasonCode,
} from "@mezbaan/contracts";
import { apiRequest, ApiError } from "../lib/api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { formatMoney } from "../lib/format-money.js";
import { AppShell } from "../components/AppShell.js";
import { Card } from "../components/Card.js";
import { InventorySubNav } from "../components/InventorySubNav.js";
import { ManagerPinApproval } from "../components/ManagerPinApproval.js";

const inputClass = "rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple";
const primaryButtonClass = "rounded-lg bg-brand-purple px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-purple-dark disabled:opacity-50";
const secondaryButtonClass = "rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-brand-purple hover:text-brand-purple disabled:opacity-50";

function ErrorNote({ error }: { error: unknown }): ReactElement | null {
  if (!error) return null;
  return <p className="mt-3 text-sm text-brand-red">{error instanceof ApiError ? error.message : "Something went wrong."}</p>;
}

const STATUS_TONE: Record<string, string> = {
  in_progress: "bg-slate-100 text-slate-600",
  submitted: "bg-brand-amber/10 text-brand-amber",
  approved: "bg-brand-green/10 text-brand-green",
};

function StockCountDetail({
  token,
  count,
  users,
  items,
  onChanged,
}: {
  token: string | null;
  count: StockCount;
  users: User[];
  items: InventoryItem[];
  onChanged: () => void;
}): ReactElement {
  const queryClient = useQueryClient();
  const itemName = (id: string): string => items.find((i) => i.id === id)?.name ?? id.slice(0, 8);
  const [draftCounts, setDraftCounts] = useState<Record<string, string>>({});

  const submitLineMutation = useMutation({
    mutationFn: (itemId: string) =>
      apiRequest(`/stock-counts/${count.id}/items/${itemId}`, { method: "POST", body: { countedQuantity: Number(draftCounts[itemId]) }, token }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["stock-count", count.id] }),
  });
  const finalizeMutation = useMutation({
    mutationFn: () => apiRequest<StockCount>(`/stock-counts/${count.id}/submit`, { method: "POST", body: {}, token }),
    onSuccess: onChanged,
  });
  const approveMutation = useMutation({
    mutationFn: (fields: { managerUserId: string; managerPin: string }) => apiRequest(`/stock-counts/${count.id}/approve`, { method: "POST", body: fields, token }),
    onSuccess: onChanged,
  });

  const allCounted = count.items.every((item) => item.countedQuantity !== null);

  return (
    <div className="border-t border-slate-100 bg-slate-50 p-4">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="text-xs uppercase tracking-wide text-slate-500">
            <th className="py-1 pr-4">Item</th>
            {count.status !== "in_progress" && <th className="py-1 pr-4">Expected</th>}
            <th className="py-1 pr-4">Counted</th>
            {count.status === "in_progress" && <th className="py-1"></th>}
          </tr>
        </thead>
        <tbody>
          {count.items.map((item) => (
            <tr key={item.id}>
              <td className="py-1 pr-4 font-medium text-slate-900">{itemName(item.itemId)}</td>
              {count.status !== "in_progress" && <td className="py-1 pr-4 tabular-nums">{item.expectedQuantity ?? "—"}</td>}
              <td className="py-1 pr-4 tabular-nums">
                {count.status === "in_progress" ? (
                  <input
                    value={draftCounts[item.itemId] ?? (item.countedQuantity !== null ? String(item.countedQuantity) : "")}
                    onChange={(e) => setDraftCounts((c) => ({ ...c, [item.itemId]: e.target.value }))}
                    type="number"
                    step="any"
                    className={`${inputClass} w-24`}
                  />
                ) : (
                  (item.countedQuantity ?? "—")
                )}
              </td>
              {count.status === "in_progress" && (
                <td className="py-1">
                  <button
                    type="button"
                    disabled={!draftCounts[item.itemId] || submitLineMutation.isPending}
                    onClick={() => submitLineMutation.mutate(item.itemId)}
                    className={secondaryButtonClass}
                  >
                    Save
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>

      {count.status === "in_progress" && (
        <button type="button" disabled={!allCounted || finalizeMutation.isPending} onClick={() => finalizeMutation.mutate()} className={`${primaryButtonClass} mt-4`}>
          {finalizeMutation.isPending ? "Submitting…" : "Submit count for approval"}
        </button>
      )}
      {count.status === "submitted" && (
        <div className="mt-4">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Approve variance (adjusts stock to match the count)</p>
          <ManagerPinApproval
            users={users}
            pending={approveMutation.isPending}
            error={approveMutation.error instanceof ApiError ? approveMutation.error.message : null}
            onApprove={(managerUserId, managerPin) => approveMutation.mutate({ managerUserId, managerPin })}
          />
        </div>
      )}
    </div>
  );
}

function StockCountsSection({
  token,
  branches,
  users,
  items,
}: {
  token: string | null;
  branches: Branch[];
  users: User[];
  items: InventoryItem[];
}): ReactElement {
  const queryClient = useQueryClient();
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);
  const branchId = selectedBranchId ?? branches[0]?.id ?? "";
  const locationsQuery = useQuery({
    queryKey: ["storage-locations", branchId],
    queryFn: () => apiRequest<StorageLocation[]>(`/storage-locations?branchId=${branchId}`, { token }),
    enabled: token !== null && branchId !== "",
  });
  const locations = locationsQuery.data ?? [];
  const locationName = (id: string): string => locations.find((l) => l.id === id)?.name ?? id.slice(0, 8);

  const countsQuery = useQuery({ queryKey: ["stock-counts"], queryFn: () => apiRequest<StockCountSummaryPage>("/stock-counts", { token }), enabled: token !== null });

  const [form, setForm] = useState<{ storageLocationId: string; countType: StockCountType }>({ storageLocationId: "", countType: "full" });
  const startMutation = useMutation({
    mutationFn: () => apiRequest<StockCount>("/stock-counts", { method: "POST", body: { branchId, storageLocationId: form.storageLocationId, countType: form.countType }, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["stock-counts"] });
      setForm({ storageLocationId: "", countType: "full" });
    },
  });

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const detailQuery = useQuery({
    queryKey: ["stock-count", expandedId],
    queryFn: () => apiRequest<StockCount>(`/stock-counts/${expandedId}`, { token }),
    enabled: token !== null && expandedId !== null,
  });

  return (
    <Card title="Stock counts">
      {branches.length > 1 && (
        <select value={branchId} onChange={(e) => setSelectedBranchId(e.target.value)} className={`${inputClass} mb-3`}>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      )}
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          startMutation.mutate();
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Location</span>
          <select value={form.storageLocationId} onChange={(e) => setForm({ ...form, storageLocationId: e.target.value })} required className={inputClass}>
            <option value="">Select…</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Type</span>
          <select value={form.countType} onChange={(e) => setForm({ ...form, countType: e.target.value as StockCountType })} className={inputClass}>
            <option value="full">Full count</option>
          </select>
        </label>
        <button type="submit" disabled={startMutation.isPending} className={primaryButtonClass}>
          {startMutation.isPending ? "Starting…" : "Start count"}
        </button>
      </form>
      <ErrorNote error={startMutation.error} />

      <table className="mt-4 w-full text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
            <th className="py-2 pr-4">Started</th>
            <th className="py-2 pr-4">Location</th>
            <th className="py-2 pr-4">Type</th>
            <th className="py-2 pr-4">Status</th>
            <th className="py-2"></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {(countsQuery.data?.items ?? []).map((count) => (
            <Fragment key={count.id}>
              <tr>
                <td className="py-2 pr-4 text-slate-600">{new Date(count.createdAt).toLocaleString()}</td>
                <td className="py-2 pr-4 text-slate-600">{locationName(count.storageLocationId)}</td>
                <td className="py-2 pr-4 text-slate-600">{count.countType}</td>
                <td className="py-2 pr-4">
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_TONE[count.status]}`}>{count.status.replace("_", " ")}</span>
                </td>
                <td className="py-2 text-right">
                  <button type="button" onClick={() => setExpandedId(expandedId === count.id ? null : count.id)} className="text-xs text-brand-purple hover:underline">
                    {expandedId === count.id ? "Hide" : "View"}
                  </button>
                </td>
              </tr>
              {expandedId === count.id && detailQuery.data && (
                <tr>
                  <td colSpan={5} className="p-0">
                    <StockCountDetail
                      token={token}
                      count={detailQuery.data}
                      users={users}
                      items={items}
                      onChanged={() => {
                        void queryClient.invalidateQueries({ queryKey: ["stock-counts"] });
                        void queryClient.invalidateQueries({ queryKey: ["stock-count", count.id] });
                      }}
                    />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
      {countsQuery.data?.items.length === 0 && <p className="py-4 text-sm text-slate-500">No stock counts yet — start one above.</p>}
    </Card>
  );
}

function WastageSection({
  token,
  branches,
  items,
}: {
  token: string | null;
  branches: Branch[];
  items: InventoryItem[];
}): ReactElement {
  const queryClient = useQueryClient();
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);
  const branchId = selectedBranchId ?? branches[0]?.id ?? "";
  const locationsQuery = useQuery({
    queryKey: ["storage-locations", branchId],
    queryFn: () => apiRequest<StorageLocation[]>(`/storage-locations?branchId=${branchId}`, { token }),
    enabled: token !== null && branchId !== "",
  });
  const locations = locationsQuery.data ?? [];
  const locationName = (id: string): string => locations.find((l) => l.id === id)?.name ?? id.slice(0, 8);
  const itemName = (id: string): string => items.find((i) => i.id === id)?.name ?? id.slice(0, 8);

  const reasonCodesQuery = useQuery({ queryKey: ["wastage-reason-codes"], queryFn: () => apiRequest<WastageReasonCode[]>("/wastage-reason-codes", { token }), enabled: token !== null });
  const entriesQuery = useQuery({ queryKey: ["wastage-entries"], queryFn: () => apiRequest<WastageEntryPage>("/wastage-entries", { token }), enabled: token !== null });
  const limitQuery = useQuery({ queryKey: ["wastage-limit-settings"], queryFn: () => apiRequest<WastageLimitSettings | null>("/wastage-limit-settings", { token }), enabled: token !== null });

  const [reasonForm, setReasonForm] = useState({ code: "", label: "" });
  const addReasonMutation = useMutation({
    mutationFn: () => apiRequest<WastageReasonCode>("/wastage-reason-codes", { method: "POST", body: reasonForm, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["wastage-reason-codes"] });
      setReasonForm({ code: "", label: "" });
    },
  });

  const [entryForm, setEntryForm] = useState({ storageLocationId: "", itemId: "", quantity: "", reasonCode: "", note: "" });
  const [needsApproval, setNeedsApproval] = useState(false);
  const recordMutation = useMutation({
    mutationFn: (managerFields?: { managerUserId: string; managerPin: string }) =>
      apiRequest("/wastage-entries", {
        method: "POST",
        body: {
          branchId,
          storageLocationId: entryForm.storageLocationId,
          itemId: entryForm.itemId,
          quantity: Number(entryForm.quantity),
          reasonCode: entryForm.reasonCode,
          note: entryForm.note || undefined,
          ...managerFields,
        },
        token,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["wastage-entries"] });
      void queryClient.invalidateQueries({ queryKey: ["reports", "stock-on-hand"] });
      setEntryForm({ storageLocationId: "", itemId: "", quantity: "", reasonCode: "", note: "" });
      setNeedsApproval(false);
    },
    onError: (error: unknown) => {
      if (error instanceof ApiError && error.statusCode === 400) setNeedsApproval(true);
    },
  });

  const usersQuery = useQuery({ queryKey: ["users"], queryFn: () => apiRequest<User[]>("/users", { token }), enabled: token !== null && needsApproval });

  return (
    <Card title="Wastage">
      {branches.length > 1 && (
        <select value={branchId} onChange={(e) => setSelectedBranchId(e.target.value)} className={`${inputClass} mb-3`}>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      )}
      <div className="mb-4 flex flex-wrap items-end gap-3 rounded-lg border border-slate-100 p-3">
        <label className="space-y-1">
          <span className="block text-xs font-medium text-slate-700">Reason code</span>
          <input value={reasonForm.code} onChange={(e) => setReasonForm({ ...reasonForm, code: e.target.value })} placeholder="spoiled" className={`${inputClass} w-32`} />
        </label>
        <label className="space-y-1">
          <span className="block text-xs font-medium text-slate-700">Label</span>
          <input value={reasonForm.label} onChange={(e) => setReasonForm({ ...reasonForm, label: e.target.value })} placeholder="Spoiled / expired" className={inputClass} />
        </label>
        <button type="button" disabled={addReasonMutation.isPending || !reasonForm.code || !reasonForm.label} onClick={() => addReasonMutation.mutate()} className={secondaryButtonClass}>
          Add reason code
        </button>
        {limitQuery.isSuccess && (
          <span className="text-xs text-slate-500">
            Own-authority limit: {limitQuery.data?.maxUnapprovedCostMinor ? formatMoney(limitQuery.data.maxUnapprovedCostMinor, "PKR") : "none configured — everything needs approval"}
          </span>
        )}
      </div>

      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          recordMutation.mutate(undefined);
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Location</span>
          <select value={entryForm.storageLocationId} onChange={(e) => setEntryForm({ ...entryForm, storageLocationId: e.target.value })} required className={inputClass}>
            <option value="">Select…</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Item</span>
          <select value={entryForm.itemId} onChange={(e) => setEntryForm({ ...entryForm, itemId: e.target.value })} required className={inputClass}>
            <option value="">Select…</option>
            {items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Quantity</span>
          <input value={entryForm.quantity} onChange={(e) => setEntryForm({ ...entryForm, quantity: e.target.value })} type="number" step="any" required className={`${inputClass} w-24`} />
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Reason</span>
          <select value={entryForm.reasonCode} onChange={(e) => setEntryForm({ ...entryForm, reasonCode: e.target.value })} required className={inputClass}>
            <option value="">Select…</option>
            {(reasonCodesQuery.data ?? []).map((r) => (
              <option key={r.code} value={r.code}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={recordMutation.isPending} className={primaryButtonClass}>
          {recordMutation.isPending ? "Recording…" : "Record wastage"}
        </button>
      </form>
      {!needsApproval && <ErrorNote error={recordMutation.error} />}

      {needsApproval && (
        <div className="mt-3">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">This exceeds the own-authority limit — manager approval required</p>
          <ManagerPinApproval
            users={usersQuery.data ?? []}
            pending={recordMutation.isPending}
            error={recordMutation.error instanceof ApiError ? recordMutation.error.message : null}
            onApprove={(managerUserId, managerPin) => recordMutation.mutate({ managerUserId, managerPin })}
          />
        </div>
      )}

      <table className="mt-4 w-full text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
            <th className="py-2 pr-4">When</th>
            <th className="py-2 pr-4">Item</th>
            <th className="py-2 pr-4">Location</th>
            <th className="py-2 pr-4">Qty</th>
            <th className="py-2 pr-4">Cost</th>
            <th className="py-2 pr-4">Reason</th>
            <th className="py-2 pr-4">Approved</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {(entriesQuery.data?.items ?? []).map((entry) => (
            <tr key={entry.id}>
              <td className="py-2 pr-4 text-slate-600">{new Date(entry.createdAt).toLocaleString()}</td>
              <td className="py-2 pr-4 font-medium text-slate-900">{itemName(entry.itemId)}</td>
              <td className="py-2 pr-4 text-slate-600">{locationName(entry.storageLocationId)}</td>
              <td className="py-2 pr-4 tabular-nums">{entry.quantity}</td>
              <td className="py-2 pr-4 tabular-nums">{entry.costMinor ? formatMoney(entry.costMinor, entry.currency ?? "PKR") : "—"}</td>
              <td className="py-2 pr-4 text-slate-600">{entry.reasonCode}</td>
              <td className="py-2 pr-4 text-slate-600">{entry.requiredApproval ? (entry.approvedByUserId ? "Yes" : "No") : "Not required"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {entriesQuery.data?.items.length === 0 && <p className="py-4 text-sm text-slate-500">No wastage recorded yet.</p>}
    </Card>
  );
}

function NegativeStockFlagsSection({
  token,
  branches,
  items,
}: {
  token: string | null;
  branches: Branch[];
  items: InventoryItem[];
}): ReactElement {
  const queryClient = useQueryClient();
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);
  const branchId = selectedBranchId ?? branches[0]?.id ?? "";
  const [showReviewed, setShowReviewed] = useState(false);

  const locationsQuery = useQuery({
    queryKey: ["storage-locations", branchId],
    queryFn: () => apiRequest<StorageLocation[]>(`/storage-locations?branchId=${branchId}`, { token }),
    enabled: token !== null && branchId !== "",
  });
  const locations = locationsQuery.data ?? [];
  const locationName = (id: string): string => locations.find((l) => l.id === id)?.name ?? id.slice(0, 8);
  const itemName = (id: string): string => items.find((i) => i.id === id)?.name ?? id.slice(0, 8);

  const flagsQuery = useQuery({
    queryKey: ["negative-stock-flags", branchId, showReviewed],
    queryFn: () => apiRequest<NegativeStockFlagPage>(`/negative-stock-flags?branchId=${branchId}&reviewed=${showReviewed}`, { token }),
    enabled: token !== null && branchId !== "",
  });

  const reviewMutation = useMutation({
    mutationFn: (flag: NegativeStockFlag) => apiRequest<NegativeStockFlag>(`/negative-stock-flags/${flag.id}/review`, { method: "POST", body: {}, token }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["negative-stock-flags", branchId] }),
  });

  return (
    <Card
      title="Negative stock flags"
      action={
        <label className="flex items-center gap-2 text-xs text-slate-600">
          <input type="checkbox" checked={showReviewed} onChange={(e) => setShowReviewed(e.target.checked)} />
          Show reviewed
        </label>
      }
    >
      {branches.length > 1 && (
        <select value={branchId} onChange={(e) => setSelectedBranchId(e.target.value)} className={`${inputClass} mb-3`}>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      )}
      <p className="mb-3 text-xs text-slate-500">
        An offline sale is always allowed to sell below zero stock (rule 12) — this flags every time it happened, so a manager can review it rather than it going unnoticed.
      </p>
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
            <th className="py-2 pr-4">When</th>
            <th className="py-2 pr-4">Item</th>
            <th className="py-2 pr-4">Location</th>
            <th className="py-2 pr-4">Quantity after</th>
            <th className="py-2"></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {(flagsQuery.data?.items ?? []).map((flag) => (
            <tr key={flag.id}>
              <td className="py-2 pr-4 text-slate-600">{new Date(flag.createdAt).toLocaleString()}</td>
              <td className="py-2 pr-4 font-medium text-slate-900">{itemName(flag.itemId)}</td>
              <td className="py-2 pr-4 text-slate-600">{locationName(flag.storageLocationId)}</td>
              <td className="py-2 pr-4 tabular-nums text-brand-red">{flag.quantityAfter}</td>
              <td className="py-2 text-right">
                {flag.reviewedAt ? (
                  <span className="text-xs text-slate-400">Reviewed</span>
                ) : (
                  <button type="button" onClick={() => reviewMutation.mutate(flag)} disabled={reviewMutation.isPending} className={secondaryButtonClass}>
                    Mark reviewed
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {flagsQuery.isSuccess && flagsQuery.data.items.length === 0 && (
        <p className="py-4 text-sm text-slate-500">{showReviewed ? "No reviewed flags yet." : "No open negative-stock flags for this branch."}</p>
      )}
    </Card>
  );
}

/**
 * Stock control (P3-12/P3-26/P3-27/P3-28): blind stock counts with
 * manager-PIN variance approval, wastage entry with reason codes and an
 * own-authority cost limit, and the negative-stock-flag review screen.
 * Backend-only since those tasks shipped; this is the first real UI for any
 * of it.
 */
export function StockControlPage(): ReactElement {
  const session = useAuthStore((state) => state.session);
  const token = session?.accessToken ?? null;

  const branchesQuery = useQuery({ queryKey: ["branches"], queryFn: () => apiRequest<Branch[]>("/branches", { token }), enabled: token !== null });
  const itemsQuery = useQuery({ queryKey: ["inventory-items"], queryFn: () => apiRequest<InventoryItem[]>("/inventory-items", { token }), enabled: token !== null });
  const usersQuery = useQuery({ queryKey: ["users"], queryFn: () => apiRequest<User[]>("/users", { token }), enabled: token !== null });

  return (
    <AppShell title="Inventory">
      <InventorySubNav />
      <div className="flex flex-col gap-6">
        <StockCountsSection token={token} branches={branchesQuery.data ?? []} users={usersQuery.data ?? []} items={itemsQuery.data ?? []} />
        <WastageSection token={token} branches={branchesQuery.data ?? []} items={itemsQuery.data ?? []} />
        <NegativeStockFlagsSection token={token} branches={branchesQuery.data ?? []} items={itemsQuery.data ?? []} />
      </div>
    </AppShell>
  );
}
