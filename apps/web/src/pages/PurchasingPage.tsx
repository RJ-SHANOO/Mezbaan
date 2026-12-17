import { Fragment, useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  Branch,
  GoodsReceivedNote,
  GoodsRejectionReasonCode,
  InventoryItem,
  PurchaseOrder,
  PurchaseOrderSummaryPage,
  PurchaseReturn,
  PurchaseReturnReasonCode,
  StorageLocation,
  Supplier,
  Unit,
  User,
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
  draft: "bg-slate-100 text-slate-600",
  approved: "bg-brand-blue/10 text-brand-blue",
  sent: "bg-brand-amber/10 text-brand-amber",
  partly_received: "bg-brand-amber/10 text-brand-amber",
  closed: "bg-brand-green/10 text-brand-green",
};

function SuppliersSection({ token }: { token: string | null }): ReactElement {
  const queryClient = useQueryClient();
  const suppliersQuery = useQuery({ queryKey: ["suppliers"], queryFn: () => apiRequest<Supplier[]>("/suppliers", { token }), enabled: token !== null });
  const [form, setForm] = useState({ name: "", contactName: "", phone: "", email: "" });

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest<Supplier>("/suppliers", {
        method: "POST",
        body: { name: form.name, contactName: form.contactName || undefined, phone: form.phone || undefined, email: form.email || undefined },
        token,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      setForm({ name: "", contactName: "", phone: "", email: "" });
    },
  });
  const toggleStatusMutation = useMutation({
    mutationFn: (supplier: Supplier) => apiRequest<Supplier>(`/suppliers/${supplier.id}`, { method: "PATCH", body: { status: supplier.status === "active" ? "inactive" : "active" }, token }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["suppliers"] }),
  });

  return (
    <Card title="Suppliers">
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          createMutation.mutate();
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Name</span>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required className={inputClass} />
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Contact name</span>
          <input value={form.contactName} onChange={(e) => setForm({ ...form, contactName: e.target.value })} className={inputClass} />
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Phone</span>
          <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={inputClass} />
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Email</span>
          <input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} type="email" className={inputClass} />
        </label>
        <button type="submit" disabled={createMutation.isPending} className={primaryButtonClass}>
          {createMutation.isPending ? "Adding…" : "Add supplier"}
        </button>
      </form>
      <ErrorNote error={createMutation.error} />

      <ul className="-my-5 mt-4 divide-y divide-slate-100">
        {(suppliersQuery.data ?? []).map((supplier) => (
          <li key={supplier.id} className="flex items-center justify-between gap-4 py-4 first:pt-0 last:pb-0">
            <div>
              <p className="font-medium text-slate-900">{supplier.name}</p>
              <p className="text-sm text-slate-500">{[supplier.contactName, supplier.phone, supplier.email].filter(Boolean).join(" · ") || "—"}</p>
            </div>
            <div className="flex items-center gap-3">
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${supplier.status === "active" ? "bg-brand-green/10 text-brand-green" : "bg-slate-100 text-slate-500"}`}>
                {supplier.status}
              </span>
              <button type="button" onClick={() => toggleStatusMutation.mutate(supplier)} disabled={toggleStatusMutation.isPending} className={secondaryButtonClass}>
                {supplier.status === "active" ? "Deactivate" : "Activate"}
              </button>
            </div>
          </li>
        ))}
        {suppliersQuery.data?.length === 0 && <p className="py-4 text-sm text-slate-500">No suppliers yet — add your first one above.</p>}
      </ul>
    </Card>
  );
}

interface POItemRow {
  itemId: string;
  quantity: string;
  unitId: string;
  unitCostMinor: string;
}
const EMPTY_PO_ROW: POItemRow = { itemId: "", quantity: "", unitId: "", unitCostMinor: "" };

function CreatePurchaseOrderSection({
  token,
  branches,
  suppliers,
  items,
  units,
  onCreated,
}: {
  token: string | null;
  branches: Branch[];
  suppliers: Supplier[];
  items: InventoryItem[];
  units: Unit[];
  onCreated: () => void;
}): ReactElement {
  const [branchId, setBranchId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [rows, setRows] = useState<POItemRow[]>([{ ...EMPTY_PO_ROW }]);

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest<PurchaseOrder>("/purchase-orders", {
        method: "POST",
        body: {
          branchId,
          supplierId,
          currency: "PKR",
          items: rows.map((r) => ({ itemId: r.itemId, quantity: Number(r.quantity), unitId: r.unitId, unitCostMinor: r.unitCostMinor })),
        },
        token,
      }),
    onSuccess: () => {
      setBranchId("");
      setSupplierId("");
      setRows([{ ...EMPTY_PO_ROW }]);
      onCreated();
    },
  });

  function updateRow(index: number, patch: Partial<POItemRow>): void {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  return (
    <Card title="Create a purchase order">
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          createMutation.mutate();
        }}
        className="flex flex-col gap-3"
      >
        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1">
            <span className="block text-sm font-medium text-slate-700">Branch</span>
            <select value={branchId} onChange={(e) => setBranchId(e.target.value)} required className={inputClass}>
              <option value="">Select…</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="block text-sm font-medium text-slate-700">Supplier</span>
            <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} required className={inputClass}>
              <option value="">Select…</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        {rows.map((row, index) => (
          <div key={index} className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-100 p-2">
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Item</span>
              <select value={row.itemId} onChange={(e) => updateRow(index, { itemId: e.target.value })} required className={inputClass}>
                <option value="">Select…</option>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Quantity</span>
              <input value={row.quantity} onChange={(e) => updateRow(index, { quantity: e.target.value })} type="number" step="any" required className={`${inputClass} w-24`} />
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Unit</span>
              <select value={row.unitId} onChange={(e) => updateRow(index, { unitId: e.target.value })} required className={inputClass}>
                <option value="">Select…</option>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.abbreviation}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Unit cost (minor units)</span>
              <input value={row.unitCostMinor} onChange={(e) => updateRow(index, { unitCostMinor: e.target.value })} type="number" required className={`${inputClass} w-32`} />
            </label>
            {rows.length > 1 && (
              <button type="button" onClick={() => setRows((current) => current.filter((_, i) => i !== index))} className="text-xs text-brand-red hover:underline">
                Remove
              </button>
            )}
          </div>
        ))}
        <button type="button" onClick={() => setRows((current) => [...current, { ...EMPTY_PO_ROW }])} className="self-start text-xs text-brand-purple hover:underline">
          + Add another item
        </button>

        <button type="submit" disabled={createMutation.isPending} className={`${primaryButtonClass} self-start`}>
          {createMutation.isPending ? "Creating…" : "Create purchase order"}
        </button>
      </form>
      <ErrorNote error={createMutation.error} />
    </Card>
  );
}

function PurchaseOrderDetail({
  token,
  po,
  users,
  locations,
  items,
  rejectionReasonCodes,
  returnReasonCodes,
  onChanged,
}: {
  token: string | null;
  po: PurchaseOrder;
  users: User[];
  locations: StorageLocation[];
  items: InventoryItem[];
  rejectionReasonCodes: GoodsRejectionReasonCode[];
  returnReasonCodes: PurchaseReturnReasonCode[];
  onChanged: () => void;
}): ReactElement {
  const queryClient = useQueryClient();
  const itemName = (id: string): string => items.find((i) => i.id === id)?.name ?? id.slice(0, 8);
  const itemTracksExpiry = (id: string): boolean => items.find((i) => i.id === id)?.tracksExpiry ?? false;

  const approveMutation = useMutation({
    mutationFn: (fields: { managerUserId: string; managerPin: string }) => apiRequest<PurchaseOrder>(`/purchase-orders/${po.id}/approve`, { method: "POST", body: fields, token }),
    onSuccess: onChanged,
  });
  const sendMutation = useMutation({
    mutationFn: () => apiRequest<PurchaseOrder>(`/purchase-orders/${po.id}/send`, { method: "POST", body: {}, token }),
    onSuccess: onChanged,
  });

  const grnsQuery = useQuery({
    queryKey: ["goods-received-notes", po.id],
    queryFn: () => apiRequest<GoodsReceivedNote[]>(`/purchase-orders/${po.id}/goods-received-notes`, { token }),
  });
  const returnsQuery = useQuery({
    queryKey: ["purchase-returns", po.id],
    queryFn: () => apiRequest<PurchaseReturn[]>(`/purchase-orders/${po.id}/purchase-returns`, { token }),
  });

  const [grnLocationId, setGrnLocationId] = useState("");
  const [grnLines, setGrnLines] = useState<Record<string, { deliveredQuantity: string; rejectedQuantity: string; rejectionReasonCode: string; invoicedUnitCostMinor: string; expiryDate: string }>>({});

  function grnLineFor(itemId: string, defaultQty: number, defaultCost: string) {
    return grnLines[itemId] ?? { deliveredQuantity: String(defaultQty), rejectedQuantity: "0", rejectionReasonCode: "", invoicedUnitCostMinor: defaultCost, expiryDate: "" };
  }

  const recordGrnMutation = useMutation({
    mutationFn: () =>
      apiRequest<GoodsReceivedNote>("/goods-received-notes", {
        method: "POST",
        body: {
          purchaseOrderId: po.id,
          storageLocationId: grnLocationId,
          items: po.items
            .filter((item) => item.quantity - item.receivedQuantity > 0)
            .map((item) => {
              const line = grnLineFor(item.id, item.quantity - item.receivedQuantity, item.unitCostMinor);
              const rejected = Number(line.rejectedQuantity || 0);
              return {
                purchaseOrderItemId: item.id,
                deliveredQuantity: Number(line.deliveredQuantity),
                ...(rejected > 0 ? { rejectedQuantity: rejected, rejectionReasonCode: line.rejectionReasonCode } : {}),
                invoicedUnitCostMinor: line.invoicedUnitCostMinor,
                // P4-11: required server-side whenever the item itself tracks
                // expiry (ignored otherwise) — without it, this line is what a
                // tracked item's real batch/expiry row comes from.
                ...(itemTracksExpiry(item.itemId) ? { expiryDate: line.expiryDate } : {}),
              };
            }),
        },
        token,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["goods-received-notes", po.id] });
      setGrnLines({});
      onChanged();
    },
  });

  const [returnLocationId, setReturnLocationId] = useState("");
  const [returnLines, setReturnLines] = useState<Record<string, { quantity: string; reasonCode: string }>>({});
  const recordReturnMutation = useMutation({
    mutationFn: () =>
      apiRequest<PurchaseReturn>("/purchase-returns", {
        method: "POST",
        body: {
          purchaseOrderId: po.id,
          storageLocationId: returnLocationId,
          items: Object.entries(returnLines)
            .filter(([, line]) => Number(line.quantity) > 0)
            .map(([purchaseOrderItemId, line]) => ({ purchaseOrderItemId, quantity: Number(line.quantity), reasonCode: line.reasonCode })),
        },
        token,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["purchase-returns", po.id] });
      setReturnLines({});
    },
  });

  const remainingToReceive = po.items.some((item) => item.quantity - item.receivedQuantity > 0);

  return (
    <div className="border-t border-slate-100 bg-slate-50 p-4">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="text-xs uppercase tracking-wide text-slate-500">
            <th className="py-1 pr-4">Item</th>
            <th className="py-1 pr-4">Ordered</th>
            <th className="py-1 pr-4">Received</th>
            <th className="py-1 pr-4">Unit cost</th>
          </tr>
        </thead>
        <tbody>
          {po.items.map((item) => (
            <tr key={item.id}>
              <td className="py-1 pr-4 font-medium text-slate-900">{itemName(item.itemId)}</td>
              <td className="py-1 pr-4 tabular-nums">{item.quantity}</td>
              <td className="py-1 pr-4 tabular-nums">{item.receivedQuantity}</td>
              <td className="py-1 pr-4 tabular-nums">{formatMoney(item.unitCostMinor, item.currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mt-4 flex flex-wrap gap-3">
        {po.status === "draft" && (
          <div className="w-full">
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Approve this order</p>
            <ManagerPinApproval
              users={users}
              pending={approveMutation.isPending}
              error={approveMutation.error instanceof ApiError ? approveMutation.error.message : null}
              onApprove={(managerUserId, managerPin) => approveMutation.mutate({ managerUserId, managerPin })}
            />
          </div>
        )}
        {po.status === "approved" && (
          <button type="button" onClick={() => sendMutation.mutate()} disabled={sendMutation.isPending} className={primaryButtonClass}>
            {sendMutation.isPending ? "Sending…" : "Mark as sent"}
          </button>
        )}
      </div>

      {(po.status === "sent" || po.status === "partly_received") && remainingToReceive && (
        <div className="mt-4 rounded-lg border border-slate-200 bg-white p-3">
          <p className="mb-2 text-sm font-semibold text-slate-700">Record goods received</p>
          <label className="mb-2 block space-y-1">
            <span className="block text-xs font-medium text-slate-700">Receiving location</span>
            <select value={grnLocationId} onChange={(e) => setGrnLocationId(e.target.value)} className={inputClass}>
              <option value="">Select…</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          {po.items
            .filter((item) => item.quantity - item.receivedQuantity > 0)
            .map((item) => {
              const remaining = item.quantity - item.receivedQuantity;
              const line = grnLineFor(item.id, remaining, item.unitCostMinor);
              return (
                <div key={item.id} className="mb-2 flex flex-wrap items-end gap-3 border-b border-slate-100 pb-2">
                  <span className="w-32 text-sm font-medium text-slate-900">{itemName(item.itemId)}</span>
                  <label className="space-y-1">
                    <span className="block text-xs text-slate-500">Delivered (of {remaining})</span>
                    <input
                      value={line.deliveredQuantity}
                      onChange={(e) => setGrnLines((c) => ({ ...c, [item.id]: { ...line, deliveredQuantity: e.target.value } }))}
                      type="number"
                      step="any"
                      className={`${inputClass} w-24`}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-xs text-slate-500">Rejected</span>
                    <input
                      value={line.rejectedQuantity}
                      onChange={(e) => setGrnLines((c) => ({ ...c, [item.id]: { ...line, rejectedQuantity: e.target.value } }))}
                      type="number"
                      step="any"
                      className={`${inputClass} w-20`}
                    />
                  </label>
                  {Number(line.rejectedQuantity || 0) > 0 && (
                    <label className="space-y-1">
                      <span className="block text-xs text-slate-500">Reason</span>
                      <select
                        value={line.rejectionReasonCode}
                        onChange={(e) => setGrnLines((c) => ({ ...c, [item.id]: { ...line, rejectionReasonCode: e.target.value } }))}
                        className={inputClass}
                      >
                        <option value="">Select…</option>
                        {rejectionReasonCodes.map((r) => (
                          <option key={r.code} value={r.code}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label className="space-y-1">
                    <span className="block text-xs text-slate-500">Invoiced unit cost</span>
                    <input
                      value={line.invoicedUnitCostMinor}
                      onChange={(e) => setGrnLines((c) => ({ ...c, [item.id]: { ...line, invoicedUnitCostMinor: e.target.value } }))}
                      type="number"
                      className={`${inputClass} w-28`}
                    />
                  </label>
                  {itemTracksExpiry(item.itemId) && (
                    <label className="space-y-1">
                      <span className="block text-xs text-slate-500">Expiry date</span>
                      <input
                        value={line.expiryDate}
                        onChange={(e) => setGrnLines((c) => ({ ...c, [item.id]: { ...line, expiryDate: e.target.value } }))}
                        type="date"
                        required
                        className={`${inputClass} w-36`}
                      />
                    </label>
                  )}
                </div>
              );
            })}
          <button
            type="button"
            onClick={() => recordGrnMutation.mutate()}
            disabled={
              recordGrnMutation.isPending ||
              grnLocationId === "" ||
              po.items
                .filter((item) => item.quantity - item.receivedQuantity > 0)
                .some((item) => itemTracksExpiry(item.itemId) && !grnLineFor(item.id, item.quantity - item.receivedQuantity, item.unitCostMinor).expiryDate)
            }
            className={primaryButtonClass}
          >
            {recordGrnMutation.isPending ? "Recording…" : "Record received goods"}
          </button>
          <ErrorNote error={recordGrnMutation.error} />
        </div>
      )}

      {(grnsQuery.data?.length ?? 0) > 0 && (
        <div className="mt-4">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Goods received notes</p>
          {grnsQuery.data!.map((note) => (
            <p key={note.id} className="text-sm text-slate-600">
              {new Date(note.createdAt).toLocaleString()} — {note.items.length} line(s)
            </p>
          ))}
        </div>
      )}

      <div className="mt-4 rounded-lg border border-slate-200 bg-white p-3">
        <p className="mb-2 text-sm font-semibold text-slate-700">Record a purchase return</p>
        <label className="mb-2 block space-y-1">
          <span className="block text-xs font-medium text-slate-700">Return from location</span>
          <select value={returnLocationId} onChange={(e) => setReturnLocationId(e.target.value)} className={inputClass}>
            <option value="">Select…</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        {po.items
          .filter((item) => item.receivedQuantity > 0)
          .map((item) => {
            const line = returnLines[item.id] ?? { quantity: "", reasonCode: "" };
            return (
              <div key={item.id} className="mb-2 flex flex-wrap items-end gap-3 border-b border-slate-100 pb-2">
                <span className="w-32 text-sm font-medium text-slate-900">{itemName(item.itemId)}</span>
                <label className="space-y-1">
                  <span className="block text-xs text-slate-500">Quantity</span>
                  <input
                    value={line.quantity}
                    onChange={(e) => setReturnLines((c) => ({ ...c, [item.id]: { ...line, quantity: e.target.value } }))}
                    type="number"
                    step="any"
                    className={`${inputClass} w-24`}
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-xs text-slate-500">Reason</span>
                  <select value={line.reasonCode} onChange={(e) => setReturnLines((c) => ({ ...c, [item.id]: { ...line, reasonCode: e.target.value } }))} className={inputClass}>
                    <option value="">Select…</option>
                    {returnReasonCodes.map((r) => (
                      <option key={r.code} value={r.code}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            );
          })}
        <button type="button" onClick={() => recordReturnMutation.mutate()} disabled={recordReturnMutation.isPending || returnLocationId === ""} className={primaryButtonClass}>
          {recordReturnMutation.isPending ? "Recording…" : "Record return"}
        </button>
        <ErrorNote error={recordReturnMutation.error} />
        {(returnsQuery.data?.length ?? 0) > 0 && (
          <p className="mt-2 text-xs text-slate-500">{returnsQuery.data!.length} return(s) already recorded against this order.</p>
        )}
      </div>
    </div>
  );
}

function PurchaseOrdersSection({
  token,
  users,
  locations,
  items,
}: {
  token: string | null;
  users: User[];
  locations: StorageLocation[];
  items: InventoryItem[];
}): ReactElement {
  const queryClient = useQueryClient();
  const posQuery = useQuery({ queryKey: ["purchase-orders"], queryFn: () => apiRequest<PurchaseOrderSummaryPage>("/purchase-orders", { token }), enabled: token !== null });
  const rejectionReasonCodesQuery = useQuery({
    queryKey: ["goods-rejection-reason-codes"],
    queryFn: () => apiRequest<GoodsRejectionReasonCode[]>("/goods-rejection-reason-codes", { token }),
    enabled: token !== null,
  });
  const returnReasonCodesQuery = useQuery({
    queryKey: ["purchase-return-reason-codes"],
    queryFn: () => apiRequest<PurchaseReturnReasonCode[]>("/purchase-return-reason-codes", { token }),
    enabled: token !== null,
  });
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const detailQuery = useQuery({
    queryKey: ["purchase-order", expandedId],
    queryFn: () => apiRequest<PurchaseOrder>(`/purchase-orders/${expandedId}`, { token }),
    enabled: token !== null && expandedId !== null,
  });

  function refresh(): void {
    void queryClient.invalidateQueries({ queryKey: ["purchase-orders"] });
    void queryClient.invalidateQueries({ queryKey: ["purchase-order", expandedId] });
  }

  return (
    <Card title="Purchase orders">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
            <th className="py-2 pr-4">Created</th>
            <th className="py-2 pr-4">Status</th>
            <th className="py-2"></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {(posQuery.data?.items ?? []).map((po) => (
            <Fragment key={po.id}>
              <tr>
                <td className="py-2 pr-4 text-slate-600">{new Date(po.createdAt).toLocaleString()}</td>
                <td className="py-2 pr-4">
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_TONE[po.status]}`}>{po.status.replace("_", " ")}</span>
                </td>
                <td className="py-2 text-right">
                  <button type="button" onClick={() => setExpandedId(expandedId === po.id ? null : po.id)} className="text-xs text-brand-purple hover:underline">
                    {expandedId === po.id ? "Hide" : "View"}
                  </button>
                </td>
              </tr>
              {expandedId === po.id && (
                <tr>
                  <td colSpan={3} className="p-0">
                    {detailQuery.data && (
                      <PurchaseOrderDetail
                        token={token}
                        po={detailQuery.data}
                        users={users}
                        locations={locations}
                        items={items}
                        rejectionReasonCodes={rejectionReasonCodesQuery.data ?? []}
                        returnReasonCodes={returnReasonCodesQuery.data ?? []}
                        onChanged={refresh}
                      />
                    )}
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
      {posQuery.data?.items.length === 0 && <p className="py-4 text-sm text-slate-500">No purchase orders yet — create one above.</p>}
    </Card>
  );
}

/**
 * Purchasing (P3-20/21/22/24): suppliers, purchase orders (draft → approve →
 * send → receive), goods-received notes and purchase returns. Backend-only
 * since those tasks shipped; this is the first real UI for any of it.
 *
 * P4-11 follow-up: the goods-received form now asks for an expiry date
 * whenever the received item itself tracks expiry — without it, this form
 * could never actually create a real batch row for such an item, even
 * though the backend has required `expiryDate` for exactly this case since
 * P4-11 shipped.
 */
export function PurchasingPage(): ReactElement {
  const session = useAuthStore((state) => state.session);
  const token = session?.accessToken ?? null;
  const queryClient = useQueryClient();

  const branchesQuery = useQuery({ queryKey: ["branches"], queryFn: () => apiRequest<Branch[]>("/branches", { token }), enabled: token !== null });
  const suppliersQuery = useQuery({ queryKey: ["suppliers"], queryFn: () => apiRequest<Supplier[]>("/suppliers", { token }), enabled: token !== null });
  const itemsQuery = useQuery({ queryKey: ["inventory-items"], queryFn: () => apiRequest<InventoryItem[]>("/inventory-items", { token }), enabled: token !== null });
  const unitsQuery = useQuery({ queryKey: ["units"], queryFn: () => apiRequest<Unit[]>("/units", { token }), enabled: token !== null });
  const usersQuery = useQuery({ queryKey: ["users"], queryFn: () => apiRequest<User[]>("/users", { token }), enabled: token !== null });
  const branches = branchesQuery.data ?? [];
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);
  const branchId = selectedBranchId ?? branches[0]?.id ?? "";
  const locationsQuery = useQuery({
    queryKey: ["storage-locations", branchId],
    queryFn: () => apiRequest<StorageLocation[]>(`/storage-locations?branchId=${branchId}`, { token }),
    enabled: token !== null && branchId !== "",
  });

  return (
    <AppShell title="Inventory">
      <InventorySubNav />
      {branches.length > 1 && (
        <div className="mb-4">
          <select value={branchId} onChange={(e) => setSelectedBranchId(e.target.value)} className={inputClass}>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="flex flex-col gap-6">
        <SuppliersSection token={token} />
        <CreatePurchaseOrderSection
          token={token}
          branches={branches}
          suppliers={suppliersQuery.data ?? []}
          items={itemsQuery.data ?? []}
          units={unitsQuery.data ?? []}
          onCreated={() => void queryClient.invalidateQueries({ queryKey: ["purchase-orders"] })}
        />
        <PurchaseOrdersSection token={token} users={usersQuery.data ?? []} locations={locationsQuery.data ?? []} items={itemsQuery.data ?? []} />
      </div>
    </AppShell>
  );
}
