import { useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Branch, InventoryCategory, InventoryItem, InventoryItemType, StorageLocation, Unit } from "@mezbaan/contracts";
import { apiRequest, ApiError } from "../lib/api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { AppShell } from "../components/AppShell.js";
import { Card } from "../components/Card.js";
import { InventorySubNav } from "../components/InventorySubNav.js";

const inputClass = "rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple";
const primaryButtonClass = "rounded-lg bg-brand-purple px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-purple-dark disabled:opacity-50";
const secondaryButtonClass = "rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-brand-purple hover:text-brand-purple disabled:opacity-50";

function ErrorNote({ error }: { error: unknown }): ReactElement | null {
  if (!error) return null;
  return <p className="mt-3 text-sm text-brand-red">{error instanceof ApiError ? error.message : "Something went wrong."}</p>;
}

function StatusBadge({ status }: { status: "active" | "inactive" }): ReactElement {
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${status === "active" ? "bg-brand-green/10 text-brand-green" : "bg-slate-100 text-slate-500"}`}>{status}</span>
  );
}

/** Units — no status field at all (packages/contracts/src/units.ts), so
 * there's nothing to deactivate; just create and rename. */
function UnitsSection({ token }: { token: string | null }): ReactElement {
  const queryClient = useQueryClient();
  const unitsQuery = useQuery({ queryKey: ["units"], queryFn: () => apiRequest<Unit[]>("/units", { token }), enabled: token !== null });
  const [name, setName] = useState("");
  const [abbreviation, setAbbreviation] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editAbbreviation, setEditAbbreviation] = useState("");

  const createMutation = useMutation({
    mutationFn: () => apiRequest<Unit>("/units", { method: "POST", body: { name, abbreviation }, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["units"] });
      setName("");
      setAbbreviation("");
    },
  });
  const updateMutation = useMutation({
    mutationFn: (id: string) => apiRequest<Unit>(`/units/${id}`, { method: "PATCH", body: { name: editName, abbreviation: editAbbreviation }, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["units"] });
      setEditingId(null);
    },
  });

  return (
    <Card title="Units">
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          createMutation.mutate();
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Kilogram" required className={inputClass} />
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Abbreviation</span>
          <input value={abbreviation} onChange={(e) => setAbbreviation(e.target.value)} placeholder="kg" required className={inputClass} />
        </label>
        <button type="submit" disabled={createMutation.isPending} className={primaryButtonClass}>
          {createMutation.isPending ? "Adding…" : "Add unit"}
        </button>
      </form>
      <ErrorNote error={createMutation.error} />

      <ul className="-my-5 mt-4 divide-y divide-slate-100">
        {(unitsQuery.data ?? []).map((unit) =>
          editingId === unit.id ? (
            <li key={unit.id} className="flex items-center gap-3 py-4 first:pt-0 last:pb-0">
              <input value={editName} onChange={(e) => setEditName(e.target.value)} className={`${inputClass} flex-1`} />
              <input value={editAbbreviation} onChange={(e) => setEditAbbreviation(e.target.value)} className={`${inputClass} w-24`} />
              <button type="button" onClick={() => updateMutation.mutate(unit.id)} disabled={updateMutation.isPending} className={secondaryButtonClass}>
                Save
              </button>
              <button type="button" onClick={() => setEditingId(null)} className="text-xs text-slate-500 hover:underline">
                Cancel
              </button>
            </li>
          ) : (
            <li key={unit.id} className="flex items-center justify-between gap-4 py-4 first:pt-0 last:pb-0">
              <div>
                <p className="font-medium text-slate-900">{unit.name}</p>
                <p className="text-sm text-slate-500">{unit.abbreviation}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingId(unit.id);
                  setEditName(unit.name);
                  setEditAbbreviation(unit.abbreviation);
                }}
                className={secondaryButtonClass}
              >
                Edit
              </button>
            </li>
          ),
        )}
        {unitsQuery.data?.length === 0 && <p className="py-4 text-sm text-slate-500">No units yet — add your first one above (e.g. kg, g, litre, piece).</p>}
      </ul>
    </Card>
  );
}

function CategoriesSection({ token }: { token: string | null }): ReactElement {
  const queryClient = useQueryClient();
  const categoriesQuery = useQuery({ queryKey: ["inventory-categories"], queryFn: () => apiRequest<InventoryCategory[]>("/inventory-categories", { token }), enabled: token !== null });
  const [name, setName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");

  const createMutation = useMutation({
    mutationFn: () => apiRequest<InventoryCategory>("/inventory-categories", { method: "POST", body: { name }, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["inventory-categories"] });
      setName("");
    },
  });
  const renameMutation = useMutation({
    mutationFn: (id: string) => apiRequest<InventoryCategory>(`/inventory-categories/${id}`, { method: "PATCH", body: { name: editName }, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["inventory-categories"] });
      setEditingId(null);
    },
  });
  const toggleStatusMutation = useMutation({
    mutationFn: (category: InventoryCategory) =>
      apiRequest<InventoryCategory>(`/inventory-categories/${category.id}`, { method: "PATCH", body: { status: category.status === "active" ? "inactive" : "active" }, token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["inventory-categories"] }),
  });

  return (
    <Card title="Inventory categories">
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          createMutation.mutate();
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Category name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Produce" required className={inputClass} />
        </label>
        <button type="submit" disabled={createMutation.isPending} className={primaryButtonClass}>
          {createMutation.isPending ? "Adding…" : "Add category"}
        </button>
      </form>
      <ErrorNote error={createMutation.error} />

      <ul className="-my-5 mt-4 divide-y divide-slate-100">
        {(categoriesQuery.data ?? []).map((category) =>
          editingId === category.id ? (
            <li key={category.id} className="flex items-center gap-3 py-4 first:pt-0 last:pb-0">
              <input value={editName} onChange={(e) => setEditName(e.target.value)} className={`${inputClass} flex-1`} />
              <button type="button" onClick={() => renameMutation.mutate(category.id)} disabled={renameMutation.isPending} className={secondaryButtonClass}>
                Save
              </button>
              <button type="button" onClick={() => setEditingId(null)} className="text-xs text-slate-500 hover:underline">
                Cancel
              </button>
            </li>
          ) : (
            <li key={category.id} className="flex items-center justify-between gap-4 py-4 first:pt-0 last:pb-0">
              <p className="font-medium text-slate-900">{category.name}</p>
              <div className="flex items-center gap-3">
                <StatusBadge status={category.status} />
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(category.id);
                    setEditName(category.name);
                  }}
                  className={secondaryButtonClass}
                >
                  Edit
                </button>
                <button type="button" onClick={() => toggleStatusMutation.mutate(category)} disabled={toggleStatusMutation.isPending} className={secondaryButtonClass}>
                  {category.status === "active" ? "Deactivate" : "Activate"}
                </button>
              </div>
            </li>
          ),
        )}
        {categoriesQuery.data?.length === 0 && <p className="py-4 text-sm text-slate-500">No categories yet — add your first one above (e.g. Produce, Meat, Dairy, Dry Goods).</p>}
      </ul>
    </Card>
  );
}

function StorageLocationsSection({ token, branches }: { token: string | null; branches: Branch[] }): ReactElement {
  const queryClient = useQueryClient();
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);
  // branches loads asynchronously (empty on first render) — a useState
  // initializer only runs once, so defaulting to branches[0] there would
  // permanently stick to "" the moment this mounts before the query
  // resolves. Falling back here instead re-derives the default on every
  // render until the user actually picks something.
  const branchId = selectedBranchId ?? branches[0]?.id ?? "";
  const locationsQuery = useQuery({
    queryKey: ["storage-locations", branchId],
    queryFn: () => apiRequest<StorageLocation[]>(`/storage-locations?branchId=${branchId}`, { token }),
    enabled: token !== null && branchId !== "",
  });
  const [name, setName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");

  const createMutation = useMutation({
    mutationFn: () => apiRequest<StorageLocation>("/storage-locations", { method: "POST", body: { branchId, name }, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["storage-locations", branchId] });
      setName("");
    },
  });
  const renameMutation = useMutation({
    mutationFn: (id: string) => apiRequest<StorageLocation>(`/storage-locations/${id}`, { method: "PATCH", body: { name: editName }, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["storage-locations", branchId] });
      setEditingId(null);
    },
  });
  const toggleDefaultMutation = useMutation({
    mutationFn: (location: StorageLocation) =>
      apiRequest<StorageLocation>(`/storage-locations/${location.id}`, { method: "PATCH", body: { isSaleDeductionDefault: !location.isSaleDeductionDefault }, token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["storage-locations", branchId] }),
  });

  return (
    <Card
      title="Storage locations"
      action={
        branches.length > 1 ? (
          <select value={branchId} onChange={(e) => setSelectedBranchId(e.target.value)} className={`${inputClass} py-1.5`}>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        ) : undefined
      }
    >
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          createMutation.mutate();
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Location name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Main store" required className={inputClass} />
        </label>
        <button type="submit" disabled={createMutation.isPending || branchId === ""} className={primaryButtonClass}>
          {createMutation.isPending ? "Adding…" : "Add location"}
        </button>
      </form>
      <ErrorNote error={createMutation.error} />

      <ul className="-my-5 mt-4 divide-y divide-slate-100">
        {(locationsQuery.data ?? []).map((location) =>
          editingId === location.id ? (
            <li key={location.id} className="flex items-center gap-3 py-4 first:pt-0 last:pb-0">
              <input value={editName} onChange={(e) => setEditName(e.target.value)} className={`${inputClass} flex-1`} />
              <button type="button" onClick={() => renameMutation.mutate(location.id)} disabled={renameMutation.isPending} className={secondaryButtonClass}>
                Save
              </button>
              <button type="button" onClick={() => setEditingId(null)} className="text-xs text-slate-500 hover:underline">
                Cancel
              </button>
            </li>
          ) : (
            <li key={location.id} className="flex items-center justify-between gap-4 py-4 first:pt-0 last:pb-0">
              <div>
                <p className="font-medium text-slate-900">{location.name}</p>
                {location.isSaleDeductionDefault && <p className="text-xs text-brand-teal">Default for sale deductions</p>}
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(location.id);
                    setEditName(location.name);
                  }}
                  className={secondaryButtonClass}
                >
                  Edit
                </button>
                <button type="button" onClick={() => toggleDefaultMutation.mutate(location)} disabled={toggleDefaultMutation.isPending} className={secondaryButtonClass}>
                  {location.isSaleDeductionDefault ? "Unset default" : "Set as sale-deduction default"}
                </button>
              </div>
            </li>
          ),
        )}
        {locationsQuery.data?.length === 0 && (
          <p className="py-4 text-sm text-slate-500">No storage locations yet — add one above (e.g. Main store, Kitchen, Bar). Sales stock deduction needs one marked as default.</p>
        )}
      </ul>
    </Card>
  );
}

interface ItemFormState {
  name: string;
  categoryId: string;
  baseUnitId: string;
  purchaseUnitId: string;
  sku: string;
  barcode: string;
  itemType: InventoryItemType;
  tracksExpiry: boolean;
}
const EMPTY_ITEM_FORM: ItemFormState = { name: "", categoryId: "", baseUnitId: "", purchaseUnitId: "", sku: "", barcode: "", itemType: "raw", tracksExpiry: false };

function ItemsSection({ token, categories, units }: { token: string | null; categories: InventoryCategory[]; units: Unit[] }): ReactElement {
  const queryClient = useQueryClient();
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const itemsQuery = useQuery({
    queryKey: ["inventory-items", categoryFilter],
    queryFn: () => apiRequest<InventoryItem[]>(`/inventory-items${categoryFilter ? `?categoryId=${categoryFilter}` : ""}`, { token }),
    enabled: token !== null,
  });
  const [form, setForm] = useState<ItemFormState>(EMPTY_ITEM_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<ItemFormState>(EMPTY_ITEM_FORM);

  function toBody(f: ItemFormState) {
    return {
      name: f.name,
      categoryId: f.categoryId,
      baseUnitId: f.baseUnitId,
      purchaseUnitId: f.purchaseUnitId || undefined,
      sku: f.sku || undefined,
      barcode: f.barcode || undefined,
      itemType: f.itemType,
      tracksExpiry: f.tracksExpiry,
    };
  }

  const createMutation = useMutation({
    mutationFn: () => apiRequest<InventoryItem>("/inventory-items", { method: "POST", body: toBody(form), token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["inventory-items"] });
      setForm(EMPTY_ITEM_FORM);
    },
  });
  const updateMutation = useMutation({
    mutationFn: (id: string) => apiRequest<InventoryItem>(`/inventory-items/${id}`, { method: "PATCH", body: toBody(editForm), token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["inventory-items"] });
      setEditingId(null);
    },
  });
  const toggleStatusMutation = useMutation({
    mutationFn: (item: InventoryItem) => apiRequest<InventoryItem>(`/inventory-items/${item.id}`, { method: "PATCH", body: { status: item.status === "active" ? "inactive" : "active" }, token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["inventory-items"] }),
  });

  const categoryName = (id: string): string => categories.find((c) => c.id === id)?.name ?? "—";
  const unitAbbr = (id: string | null): string => (id ? (units.find((u) => u.id === id)?.abbreviation ?? "—") : "—");

  return (
    <Card title="Inventory items">
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          createMutation.mutate();
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Name</span>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Chicken breast" required className={inputClass} />
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Category</span>
          <select value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })} required className={inputClass}>
            <option value="">Select…</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Base unit</span>
          <select value={form.baseUnitId} onChange={(e) => setForm({ ...form, baseUnitId: e.target.value })} required className={inputClass}>
            <option value="">Select…</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.abbreviation})
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Purchase unit</span>
          <select value={form.purchaseUnitId} onChange={(e) => setForm({ ...form, purchaseUnitId: e.target.value })} className={inputClass}>
            <option value="">Same as base</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.abbreviation})
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">SKU</span>
          <input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} className={inputClass} />
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Type</span>
          <select value={form.itemType} onChange={(e) => setForm({ ...form, itemType: e.target.value as InventoryItemType })} className={inputClass}>
            <option value="raw">Raw</option>
            <option value="semi_finished">Semi-finished</option>
          </select>
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm text-slate-700">
          <input type="checkbox" checked={form.tracksExpiry} onChange={(e) => setForm({ ...form, tracksExpiry: e.target.checked })} />
          Tracks expiry
        </label>
        <button type="submit" disabled={createMutation.isPending} className={primaryButtonClass}>
          {createMutation.isPending ? "Adding…" : "Add item"}
        </button>
      </form>
      <ErrorNote error={createMutation.error} />

      <div className="mt-4 flex items-center gap-2">
        <span className="text-sm text-slate-600">Filter:</span>
        <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className={`${inputClass} py-1.5`}>
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
              <th className="py-2 pr-4">Name</th>
              <th className="py-2 pr-4">Category</th>
              <th className="py-2 pr-4">Base unit</th>
              <th className="py-2 pr-4">Purchase unit</th>
              <th className="py-2 pr-4">SKU</th>
              <th className="py-2 pr-4">Type</th>
              <th className="py-2 pr-4">Status</th>
              <th className="py-2"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(itemsQuery.data ?? []).map((item) =>
              editingId === item.id ? (
                <tr key={item.id}>
                  <td className="py-2 pr-4">
                    <input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className={`${inputClass} w-full`} />
                  </td>
                  <td className="py-2 pr-4">
                    <select value={editForm.categoryId} onChange={(e) => setEditForm({ ...editForm, categoryId: e.target.value })} className={inputClass}>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2 pr-4">
                    <select value={editForm.baseUnitId} onChange={(e) => setEditForm({ ...editForm, baseUnitId: e.target.value })} className={inputClass}>
                      {units.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.abbreviation}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2 pr-4">
                    <select value={editForm.purchaseUnitId} onChange={(e) => setEditForm({ ...editForm, purchaseUnitId: e.target.value })} className={inputClass}>
                      <option value="">Same as base</option>
                      {units.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.abbreviation}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2 pr-4">
                    <input value={editForm.sku} onChange={(e) => setEditForm({ ...editForm, sku: e.target.value })} className={`${inputClass} w-24`} />
                  </td>
                  <td className="py-2 pr-4">
                    <select value={editForm.itemType} onChange={(e) => setEditForm({ ...editForm, itemType: e.target.value as InventoryItemType })} className={inputClass}>
                      <option value="raw">Raw</option>
                      <option value="semi_finished">Semi-finished</option>
                    </select>
                  </td>
                  <td className="py-2 pr-4" colSpan={2}>
                    <button type="button" onClick={() => updateMutation.mutate(item.id)} disabled={updateMutation.isPending} className={secondaryButtonClass}>
                      Save
                    </button>
                    <button type="button" onClick={() => setEditingId(null)} className="ml-2 text-xs text-slate-500 hover:underline">
                      Cancel
                    </button>
                  </td>
                </tr>
              ) : (
                <tr key={item.id}>
                  <td className="py-2 pr-4 font-medium text-slate-900">{item.name}</td>
                  <td className="py-2 pr-4 text-slate-600">{categoryName(item.categoryId)}</td>
                  <td className="py-2 pr-4 text-slate-600">{unitAbbr(item.baseUnitId)}</td>
                  <td className="py-2 pr-4 text-slate-600">{item.purchaseUnitId ? unitAbbr(item.purchaseUnitId) : "—"}</td>
                  <td className="py-2 pr-4 text-slate-600">{item.sku ?? "—"}</td>
                  <td className="py-2 pr-4 text-slate-600">{item.itemType === "semi_finished" ? "Semi-finished" : "Raw"}</td>
                  <td className="py-2 pr-4">
                    <StatusBadge status={item.status} />
                  </td>
                  <td className="py-2 text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(item.id);
                        setEditForm({
                          name: item.name,
                          categoryId: item.categoryId,
                          baseUnitId: item.baseUnitId,
                          purchaseUnitId: item.purchaseUnitId ?? "",
                          sku: item.sku ?? "",
                          barcode: item.barcode ?? "",
                          itemType: item.itemType,
                          tracksExpiry: item.tracksExpiry,
                        });
                      }}
                      className={secondaryButtonClass}
                    >
                      Edit
                    </button>
                    <button type="button" onClick={() => toggleStatusMutation.mutate(item)} disabled={toggleStatusMutation.isPending} className={`${secondaryButtonClass} ml-2`}>
                      {item.status === "active" ? "Deactivate" : "Activate"}
                    </button>
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
        {itemsQuery.data?.length === 0 && <p className="py-4 text-sm text-slate-500">No inventory items yet — add your first one above.</p>}
      </div>
    </Card>
  );
}

/**
 * Inventory catalog — units, categories, storage locations and items
 * (P3-07/P3-08): the foundation every other inventory screen (stock levels,
 * purchasing, stock counts) is built on. Backend-only since those tasks
 * shipped; this is the first real UI for any of it.
 */
export function InventoryCatalogPage(): ReactElement {
  const session = useAuthStore((state) => state.session);
  const token = session?.accessToken ?? null;

  const branchesQuery = useQuery({ queryKey: ["branches"], queryFn: () => apiRequest<Branch[]>("/branches", { token }), enabled: token !== null });
  const categoriesQuery = useQuery({ queryKey: ["inventory-categories"], queryFn: () => apiRequest<InventoryCategory[]>("/inventory-categories", { token }), enabled: token !== null });
  const unitsQuery = useQuery({ queryKey: ["units"], queryFn: () => apiRequest<Unit[]>("/units", { token }), enabled: token !== null });

  return (
    <AppShell title="Inventory">
      <InventorySubNav />
      <div className="flex flex-col gap-6">
        <UnitsSection token={token} />
        <CategoriesSection token={token} />
        <StorageLocationsSection token={token} branches={branchesQuery.data ?? []} />
        <ItemsSection token={token} categories={categoriesQuery.data ?? []} units={unitsQuery.data ?? []} />
      </div>
    </AppShell>
  );
}
