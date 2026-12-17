import { useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type {
  Branch,
  CentralGoodsReceivedNote,
  CentralPurchaseOrder,
  CentralPurchaseOrderSummary,
  CentralPurchaseOrderSummaryPage,
  GoodsRejectionReasonCode,
  InventoryItem,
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

const inputClass = "rounded-lg border border-slate-300 px-2 py-1.5 text-xs focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple";
const primaryButtonClass = "rounded-lg bg-brand-purple px-3 py-1.5 text-xs font-medium text-white transition hover:bg-brand-purple-dark disabled:opacity-50";
const secondaryButtonClass = "rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-brand-purple hover:text-brand-purple disabled:opacity-50";

function ErrorNote({ error }: { error: unknown }): ReactElement | null {
  if (!error) return null;
  return <p className="mt-2 text-xs text-brand-red">{error instanceof ApiError ? error.message : "Something went wrong."}</p>;
}

const STATUS_TONE: Record<string, string> = {
  draft: "bg-slate-100 text-slate-600",
  approved: "bg-brand-blue/10 text-brand-blue",
  sent: "bg-brand-amber/10 text-brand-amber",
  partly_received: "bg-brand-amber/10 text-brand-amber",
  closed: "bg-brand-green/10 text-brand-green",
};

/**
 * P4-13: one negotiated purchase order whose lines split across several
 * branches, each receiving its own allocation independently — the
 * restaurant-wide counterpart to a single branch's own purchase order
 * (PurchasingPage). Same purchasing.manage/purchasing.receive permissions
 * and ManagerPinService approval as a branch-level PO, reused rather than
 * duplicated (CLAUDE.md's own reasoning for sharing them).
 */
export function CentralPurchasingPage(): ReactElement {
  const session = useAuthStore((state) => state.session);
  const token = session?.accessToken ?? null;

  const branchesQuery = useQuery({ queryKey: ["branches"], queryFn: () => apiRequest<Branch[]>("/branches", { token }), enabled: token !== null });
  const suppliersQuery = useQuery({ queryKey: ["suppliers"], queryFn: () => apiRequest<Supplier[]>("/suppliers", { token }), enabled: token !== null });
  const itemsQuery = useQuery({ queryKey: ["inventory-items"], queryFn: () => apiRequest<InventoryItem[]>("/inventory-items", { token }), enabled: token !== null });
  const unitsQuery = useQuery({ queryKey: ["units"], queryFn: () => apiRequest<Unit[]>("/units", { token }), enabled: token !== null });
  const usersQuery = useQuery({ queryKey: ["users"], queryFn: () => apiRequest<User[]>("/users", { token }), enabled: token !== null });
  const rejectionReasonCodesQuery = useQuery({
    queryKey: ["goods-rejection-reason-codes"],
    queryFn: () => apiRequest<GoodsRejectionReasonCode[]>("/goods-rejection-reason-codes", { token }),
    enabled: token !== null,
  });

  const branches = branchesQuery.data ?? [];
  const suppliers = suppliersQuery.data ?? [];
  const items = itemsQuery.data ?? [];
  const units = unitsQuery.data ?? [];
  const users = usersQuery.data ?? [];
  const rejectionReasonCodes = rejectionReasonCodesQuery.data ?? [];

  const [expandedId, setExpandedId] = useState<string | null>(null);

  const listQuery = useQuery({
    queryKey: ["central-purchase-orders"],
    queryFn: () => apiRequest<CentralPurchaseOrderSummaryPage>("/central-purchase-orders?limit=20", { token }),
    enabled: token !== null,
  });

  return (
    <AppShell title="Inventory">
      <InventorySubNav />

      <div className="mb-6">
        <CreateCentralPurchaseOrderSection token={token} branches={branches} suppliers={suppliers} items={items} units={units} onCreated={() => void listQuery.refetch()} />
      </div>

      <Card title="Central purchase orders">
        {listQuery.isLoading && <p className="text-sm text-slate-500">Loading…</p>}
        {listQuery.isError && <p className="text-sm text-brand-red">Couldn't load central purchase orders.</p>}
        {listQuery.isSuccess && listQuery.data.items.length === 0 && <p className="text-sm text-slate-500">No central purchase orders yet.</p>}

        {listQuery.isSuccess && listQuery.data.items.length > 0 && (
          <ul className="-my-3 divide-y divide-slate-100">
            {listQuery.data.items.map((order: CentralPurchaseOrderSummary) => (
              <li key={order.id} className="py-3">
                <button
                  type="button"
                  onClick={() => setExpandedId(expandedId === order.id ? null : order.id)}
                  className="flex w-full items-center justify-between gap-4 text-left"
                >
                  <div>
                    <p className="text-sm font-medium text-slate-900">{suppliers.find((s) => s.id === order.supplierId)?.name ?? order.supplierId.slice(0, 8)}</p>
                    <p className="text-xs text-slate-500">Created {new Date(order.createdAt).toLocaleString()}</p>
                  </div>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_TONE[order.status] ?? ""}`}>{order.status.replace(/_/g, " ")}</span>
                </button>

                {expandedId === order.id && (
                  <div className="mt-3">
                    <CentralPurchaseOrderDetail
                      token={token}
                      orderId={order.id}
                      branches={branches}
                      items={items}
                      users={users}
                      rejectionReasonCodes={rejectionReasonCodes}
                      onChanged={() => void listQuery.refetch()}
                    />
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

interface AllocationRow {
  branchId: string;
  quantity: string;
}
interface ItemRow {
  itemId: string;
  unitId: string;
  unitCostMinor: string;
  allocations: AllocationRow[];
}
const EMPTY_ALLOCATION: AllocationRow = { branchId: "", quantity: "" };
const EMPTY_ITEM_ROW: ItemRow = { itemId: "", unitId: "", unitCostMinor: "", allocations: [{ ...EMPTY_ALLOCATION }] };

function CreateCentralPurchaseOrderSection({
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
  const [supplierId, setSupplierId] = useState("");
  const [rows, setRows] = useState<ItemRow[]>([{ ...EMPTY_ITEM_ROW, allocations: [{ ...EMPTY_ALLOCATION }] }]);

  function updateRow(index: number, patch: Partial<ItemRow>): void {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }
  function updateAllocation(rowIndex: number, allocIndex: number, patch: Partial<AllocationRow>): void {
    setRows((current) =>
      current.map((row, i) => (i === rowIndex ? { ...row, allocations: row.allocations.map((a, j) => (j === allocIndex ? { ...a, ...patch } : a)) } : row)),
    );
  }

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest<CentralPurchaseOrder>("/central-purchase-orders", {
        method: "POST",
        body: {
          supplierId,
          currency: "PKR",
          items: rows.map((r) => ({
            itemId: r.itemId,
            unitId: r.unitId,
            unitCostMinor: r.unitCostMinor,
            allocations: r.allocations.map((a) => ({ branchId: a.branchId, quantity: Number(a.quantity) })),
          })),
        },
        token,
      }),
    onSuccess: () => {
      setSupplierId("");
      setRows([{ ...EMPTY_ITEM_ROW, allocations: [{ ...EMPTY_ALLOCATION }] }]);
      onCreated();
    },
  });

  return (
    <Card title="Create a central purchase order">
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          createMutation.mutate();
        }}
        className="flex flex-col gap-3"
      >
        <label className="space-y-1">
          <span className="block text-xs font-medium text-slate-700">Supplier</span>
          <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} required className={inputClass}>
            <option value="">Select…</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>

        {rows.map((row, rowIndex) => (
          <div key={rowIndex} className="space-y-2 rounded-lg border border-slate-200 p-3">
            <div className="flex flex-wrap items-end gap-2">
              <label className="space-y-1">
                <span className="block text-xs font-medium text-slate-700">Item</span>
                <select value={row.itemId} onChange={(e) => updateRow(rowIndex, { itemId: e.target.value })} required className={inputClass}>
                  <option value="">Select…</option>
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="block text-xs font-medium text-slate-700">Unit</span>
                <select value={row.unitId} onChange={(e) => updateRow(rowIndex, { unitId: e.target.value })} required className={inputClass}>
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
                <input value={row.unitCostMinor} onChange={(e) => updateRow(rowIndex, { unitCostMinor: e.target.value })} type="number" required className={`${inputClass} w-28`} />
              </label>
              {rows.length > 1 && (
                <button type="button" onClick={() => setRows((current) => current.filter((_, i) => i !== rowIndex))} className="text-xs text-brand-red hover:underline">
                  Remove item
                </button>
              )}
            </div>

            <div className="space-y-1 pl-3">
              <span className="block text-xs font-medium text-slate-500">Branch allocations</span>
              {row.allocations.map((alloc, allocIndex) => (
                <div key={allocIndex} className="flex flex-wrap items-end gap-2">
                  <select value={alloc.branchId} onChange={(e) => updateAllocation(rowIndex, allocIndex, { branchId: e.target.value })} required className={inputClass}>
                    <option value="">Branch…</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                  <input
                    value={alloc.quantity}
                    onChange={(e) => updateAllocation(rowIndex, allocIndex, { quantity: e.target.value })}
                    type="number"
                    step="any"
                    required
                    placeholder="Quantity"
                    className={`${inputClass} w-24`}
                  />
                  {row.allocations.length > 1 && (
                    <button
                      type="button"
                      onClick={() => updateRow(rowIndex, { allocations: row.allocations.filter((_, j) => j !== allocIndex) })}
                      className="text-xs text-brand-red hover:underline"
                    >
                      Remove
                    </button>
                  )}
                </div>
              ))}
              <button
                type="button"
                onClick={() => updateRow(rowIndex, { allocations: [...row.allocations, { ...EMPTY_ALLOCATION }] })}
                className="text-xs text-brand-purple hover:underline"
              >
                + Add branch allocation
              </button>
            </div>
          </div>
        ))}
        <button
          type="button"
          onClick={() => setRows((current) => [...current, { ...EMPTY_ITEM_ROW, allocations: [{ ...EMPTY_ALLOCATION }] }])}
          className="self-start text-xs text-brand-purple hover:underline"
        >
          + Add another item
        </button>

        <button type="submit" disabled={createMutation.isPending} className={`${primaryButtonClass} self-start`}>
          {createMutation.isPending ? "Creating…" : "Create central purchase order"}
        </button>
        <ErrorNote error={createMutation.error} />
      </form>
    </Card>
  );
}

function CentralPurchaseOrderDetail({
  token,
  orderId,
  branches,
  items,
  users,
  rejectionReasonCodes,
  onChanged,
}: {
  token: string | null;
  orderId: string;
  branches: Branch[];
  items: InventoryItem[];
  users: User[];
  rejectionReasonCodes: GoodsRejectionReasonCode[];
  onChanged: () => void;
}): ReactElement {
  const branchName = (id: string): string => branches.find((b) => b.id === id)?.name ?? id.slice(0, 8);
  const itemName = (id: string): string => items.find((i) => i.id === id)?.name ?? id.slice(0, 8);

  const orderQuery = useQuery({
    queryKey: ["central-purchase-order", orderId],
    queryFn: () => apiRequest<CentralPurchaseOrder>(`/central-purchase-orders/${orderId}`, { token }),
    enabled: token !== null,
  });
  const grnsQuery = useQuery({
    queryKey: ["central-goods-received-notes", orderId],
    queryFn: () => apiRequest<CentralGoodsReceivedNote[]>(`/central-purchase-orders/${orderId}/goods-received-notes`, { token }),
    enabled: token !== null,
  });

  const [needsApproval, setNeedsApproval] = useState(false);
  const approveMutation = useMutation({
    mutationFn: (fields: { managerUserId: string; managerPin: string }) =>
      apiRequest<CentralPurchaseOrder>(`/central-purchase-orders/${orderId}/approve`, { method: "POST", body: fields, token }),
    onSuccess: () => {
      void orderQuery.refetch();
      onChanged();
    },
  });
  const sendMutation = useMutation({
    mutationFn: () => apiRequest<CentralPurchaseOrder>(`/central-purchase-orders/${orderId}/send`, { method: "POST", token }),
    onSuccess: () => {
      void orderQuery.refetch();
      onChanged();
    },
  });

  const [receiveBranchId, setReceiveBranchId] = useState("");
  const locationsQuery = useQuery({
    queryKey: ["storage-locations", receiveBranchId],
    queryFn: () => apiRequest<StorageLocation[]>(`/storage-locations?branchId=${receiveBranchId}`, { token }),
    enabled: token !== null && receiveBranchId !== "",
  });
  const [receiveLocationId, setReceiveLocationId] = useState("");
  const [receiveLines, setReceiveLines] = useState<Record<string, { deliveredQuantity: string; rejectedQuantity: string; rejectionReasonCode: string; invoicedUnitCostMinor: string }>>({});

  function lineFor(allocationId: string, defaultQty: number, defaultCost: string) {
    return receiveLines[allocationId] ?? { deliveredQuantity: String(defaultQty), rejectedQuantity: "0", rejectionReasonCode: "", invoicedUnitCostMinor: defaultCost };
  }

  const pendingAllocationsForBranch =
    orderQuery.data?.items.flatMap((item) =>
      item.allocations
        .filter((a) => a.branchId === receiveBranchId && a.quantity - a.receivedQuantity > 0)
        .map((a) => ({ allocation: a, itemId: item.itemId, unitCostMinor: item.unitCostMinor })),
    ) ?? [];

  const recordGrnMutation = useMutation({
    mutationFn: () =>
      apiRequest<CentralGoodsReceivedNote>("/central-goods-received-notes", {
        method: "POST",
        body: {
          centralPurchaseOrderId: orderId,
          branchId: receiveBranchId,
          storageLocationId: receiveLocationId,
          items: pendingAllocationsForBranch.map(({ allocation, unitCostMinor }) => {
            const line = lineFor(allocation.id, allocation.quantity - allocation.receivedQuantity, unitCostMinor);
            const rejected = Number(line.rejectedQuantity || 0);
            return {
              centralPurchaseOrderAllocationId: allocation.id,
              deliveredQuantity: Number(line.deliveredQuantity),
              ...(rejected > 0 ? { rejectedQuantity: rejected, rejectionReasonCode: line.rejectionReasonCode } : {}),
              invoicedUnitCostMinor: line.invoicedUnitCostMinor,
            };
          }),
        },
        token,
      }),
    onSuccess: () => {
      setReceiveLines({});
      void orderQuery.refetch();
      void grnsQuery.refetch();
      onChanged();
    },
  });

  if (!orderQuery.isSuccess) {
    return <p className="text-xs text-slate-500">{orderQuery.isError ? "Couldn't load this order." : "Loading…"}</p>;
  }
  const order = orderQuery.data;

  return (
    <div className="space-y-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
      <table className="w-full text-xs text-slate-700">
        <thead>
          <tr className="text-left text-slate-400">
            <th className="font-normal">Item</th>
            <th className="font-normal">Unit cost</th>
            <th className="font-normal">Allocations (branch: ordered / received)</th>
          </tr>
        </thead>
        <tbody>
          {order.items.map((item) => (
            <tr key={item.id} className="border-t border-slate-100">
              <td className="py-1 pr-4">{itemName(item.itemId)}</td>
              <td className="py-1 pr-4 tabular-nums">{formatMoney(item.unitCostMinor, item.currency)}</td>
              <td className="py-1">
                {item.allocations.map((a) => `${branchName(a.branchId)}: ${a.quantity} / ${a.receivedQuantity}`).join(", ")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
        {order.status === "draft" && !needsApproval && (
          <button type="button" onClick={() => setNeedsApproval(true)} className={primaryButtonClass}>
            Approve…
          </button>
        )}
        {order.status === "approved" && (
          <button type="button" onClick={() => sendMutation.mutate()} disabled={sendMutation.isPending} className={primaryButtonClass}>
            {sendMutation.isPending ? "Sending…" : "Mark sent"}
          </button>
        )}
      </div>
      {needsApproval && (
        <ManagerPinApproval
          users={users}
          pending={approveMutation.isPending}
          error={approveMutation.error instanceof ApiError ? approveMutation.error.message : null}
          onApprove={(managerUserId, managerPin) => approveMutation.mutate({ managerUserId, managerPin })}
        />
      )}
      <ErrorNote error={sendMutation.error} />

      {(order.status === "sent" || order.status === "partly_received") && (
        <div className="border-t border-slate-100 pt-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Receive at a branch</p>
          <div className="flex flex-wrap items-end gap-2">
            <select value={receiveBranchId} onChange={(e) => setReceiveBranchId(e.target.value)} className={inputClass}>
              <option value="">Branch…</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            {receiveBranchId && (
              <select value={receiveLocationId} onChange={(e) => setReceiveLocationId(e.target.value)} className={inputClass}>
                <option value="">Storage location…</option>
                {(locationsQuery.data ?? []).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {receiveBranchId && pendingAllocationsForBranch.length === 0 && <p className="mt-2 text-xs text-slate-500">Nothing left to receive at this branch.</p>}

          {receiveBranchId &&
            pendingAllocationsForBranch.map(({ allocation, itemId, unitCostMinor }) => {
              const remaining = allocation.quantity - allocation.receivedQuantity;
              const line = lineFor(allocation.id, remaining, unitCostMinor);
              return (
                <div key={allocation.id} className="mt-2 flex flex-wrap items-end gap-2 rounded-md bg-white p-2 ring-1 ring-slate-200">
                  <span className="text-xs font-medium text-slate-700">
                    {itemName(itemId)} ({remaining} remaining)
                  </span>
                  <label className="space-y-1">
                    <span className="block text-xs text-slate-500">Delivered</span>
                    <input
                      value={line.deliveredQuantity}
                      onChange={(e) => setReceiveLines({ ...receiveLines, [allocation.id]: { ...line, deliveredQuantity: e.target.value } })}
                      type="number"
                      step="any"
                      className={`${inputClass} w-20`}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-xs text-slate-500">Rejected</span>
                    <input
                      value={line.rejectedQuantity}
                      onChange={(e) => setReceiveLines({ ...receiveLines, [allocation.id]: { ...line, rejectedQuantity: e.target.value } })}
                      type="number"
                      step="any"
                      className={`${inputClass} w-20`}
                    />
                  </label>
                  {Number(line.rejectedQuantity) > 0 && (
                    <label className="space-y-1">
                      <span className="block text-xs text-slate-500">Reason</span>
                      <select
                        value={line.rejectionReasonCode}
                        onChange={(e) => setReceiveLines({ ...receiveLines, [allocation.id]: { ...line, rejectionReasonCode: e.target.value } })}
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
                      onChange={(e) => setReceiveLines({ ...receiveLines, [allocation.id]: { ...line, invoicedUnitCostMinor: e.target.value } })}
                      type="number"
                      className={`${inputClass} w-24`}
                    />
                  </label>
                </div>
              );
            })}

          {receiveBranchId && pendingAllocationsForBranch.length > 0 && (
            <button
              type="button"
              onClick={() => recordGrnMutation.mutate()}
              disabled={recordGrnMutation.isPending || !receiveLocationId}
              className={`${secondaryButtonClass} mt-2`}
            >
              {recordGrnMutation.isPending ? "Recording…" : "Record receipt"}
            </button>
          )}
          <ErrorNote error={recordGrnMutation.error} />
        </div>
      )}

      {grnsQuery.isSuccess && grnsQuery.data.length > 0 && (
        <div className="border-t border-slate-100 pt-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Goods received notes</p>
          <ul className="space-y-1 text-xs text-slate-600">
            {grnsQuery.data.map((note) => (
              <li key={note.id}>
                {branchName(note.branchId)} — {new Date(note.createdAt).toLocaleString()} ({note.items.length} line{note.items.length === 1 ? "" : "s"})
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
