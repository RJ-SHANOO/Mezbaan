import { useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Branch, Category, ModifierGroup, ModifierOption, OrderType, PriceList, PriceListItem, Product, ProductModifierGroup, ProductVariant } from "@mezbaan/contracts";
import { minorUnitExponent } from "@mezbaan/domain";
import { apiRequest, uploadImage, ApiError } from "../lib/api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { AppShell } from "../components/AppShell.js";
import { Card } from "../components/Card.js";

const inputClass = "rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple";
const primaryButtonClass = "rounded-lg bg-brand-purple px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-purple-dark disabled:opacity-50";
const secondaryButtonClass = "rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-brand-purple hover:text-brand-purple disabled:opacity-50";
const DEFAULT_CURRENCY = "PKR";
const ORDER_TYPES: OrderType[] = ["dine_in", "takeaway", "delivery"];

function ErrorNote({ error }: { error: unknown }): ReactElement | null {
  if (!error) return null;
  return <p className="mt-3 text-sm text-brand-red">{error instanceof ApiError ? error.message : "Something went wrong."}</p>;
}

function StatusBadge({ status }: { status: string }): ReactElement {
  const tone = status === "active" || status === "published" ? "bg-brand-green/10 text-brand-green" : status === "draft" ? "bg-amber-100 text-amber-700" : "bg-slate-100 text-slate-500";
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone}`}>{status}</span>;
}

/** P2-44: uploads straight to POST /images on file select, then hands the
 * caller back the real URL to include in its own create/update body — the
 * same two-step "upload, then PATCH the URL in" flow every entity with an
 * imageUrl already supports server-side (products, categories, receipt
 * settings), just never had a screen drive it until now. A thumbnail shows
 * whatever's currently set, same fallback-to-initial shape the POS screen's
 * own ProductGrid uses when there's no image yet. */
function ImageUploadField({ token, name, imageUrl, onChange }: { token: string | null; name: string; imageUrl: string | null; onChange: (url: string | null) => void }): ReactElement {
  const [error, setError] = useState<string | null>(null);
  const uploadMutation = useMutation({
    mutationFn: (file: File) => uploadImage(file, token),
    onSuccess: (result) => {
      setError(null);
      onChange(result.url);
    },
    onError: (err: unknown) => setError(err instanceof ApiError ? err.message : "Couldn't upload that image."),
  });

  return (
    <div className="space-y-1">
      <span className="block text-sm font-medium text-slate-700">Photo</span>
      <div className="flex items-center gap-2">
        {imageUrl ? (
          <img src={imageUrl} alt="" className="h-10 w-10 rounded-md object-cover ring-1 ring-slate-200" />
        ) : (
          <div className="flex h-10 w-10 items-center justify-center rounded-md bg-slate-100 text-sm font-semibold text-slate-400">{name.charAt(0).toUpperCase() || "?"}</div>
        )}
        <label className="cursor-pointer text-xs font-medium text-brand-purple hover:underline">
          {uploadMutation.isPending ? "Uploading…" : imageUrl ? "Replace" : "Upload"}
          <input
            type="file"
            accept="image/*"
            className="hidden"
            disabled={uploadMutation.isPending}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) uploadMutation.mutate(file);
            }}
          />
        </label>
        {imageUrl && (
          <button type="button" onClick={() => onChange(null)} className="text-xs text-slate-400 hover:text-brand-red hover:underline">
            Remove
          </button>
        )}
      </div>
      {error && <p className="text-xs text-brand-red">{error}</p>}
    </div>
  );
}

/** unitPriceMinor travels as a decimal-string over the wire (see
 * price-lists.ts's own docs) — these two helpers are the one place this
 * page converts between that and a human-typed major-unit price (e.g.
 * "250.00"), using the currency's own real minor-unit exponent rather than
 * assuming 2 everywhere. */
function minorToMajorString(minor: string, currency: string): string {
  const exponent = minorUnitExponent(currency);
  const value = Number(minor) / 10 ** exponent;
  return value.toFixed(exponent);
}
function majorToMinorString(major: string, currency: string): string {
  const exponent = minorUnitExponent(currency);
  const value = Math.round(Number(major) * 10 ** exponent);
  return String(value);
}

function CategoriesSection({ token }: { token: string | null }): ReactElement {
  const queryClient = useQueryClient();
  const categoriesQuery = useQuery({ queryKey: ["categories"], queryFn: () => apiRequest<Category[]>("/categories", { token }), enabled: token !== null });
  const [name, setName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");

  const createMutation = useMutation({
    mutationFn: () => apiRequest<Category>("/categories", { method: "POST", body: { name }, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["categories"] });
      setName("");
    },
  });
  const renameMutation = useMutation({
    mutationFn: (id: string) => apiRequest<Category>(`/categories/${id}`, { method: "PATCH", body: { name: editName }, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["categories"] });
      setEditingId(null);
    },
  });
  const toggleStatusMutation = useMutation({
    mutationFn: (category: Category) => apiRequest<Category>(`/categories/${category.id}`, { method: "PATCH", body: { status: category.status === "active" ? "inactive" : "active" }, token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["categories"] }),
  });

  return (
    <Card title="Menu categories">
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          createMutation.mutate();
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Category name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Burgers" required className={inputClass} />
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
        {categoriesQuery.data?.length === 0 && <p className="py-4 text-sm text-slate-500">No menu categories yet — add your first one above (e.g. Burgers, Drinks, Sides).</p>}
      </ul>
    </Card>
  );
}

interface ProductFormState {
  name: string;
  categoryId: string;
  sku: string;
  imageUrl: string | null;
}
const EMPTY_PRODUCT_FORM: ProductFormState = { name: "", categoryId: "", sku: "", imageUrl: null };

function ProductsSection({ token, categories }: { token: string | null; categories: Category[] }): ReactElement {
  const queryClient = useQueryClient();
  const [categoryFilter, setCategoryFilter] = useState("");
  const productsQuery = useQuery({
    queryKey: ["products", categoryFilter],
    queryFn: () => apiRequest<Product[]>(`/products${categoryFilter ? `?categoryId=${categoryFilter}` : ""}`, { token }),
    enabled: token !== null,
  });
  const [form, setForm] = useState<ProductFormState>(EMPTY_PRODUCT_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<ProductFormState>(EMPTY_PRODUCT_FORM);

  function toBody(f: ProductFormState) {
    return { name: f.name, categoryId: f.categoryId, sku: f.sku || undefined };
  }

  const createMutation = useMutation({
    mutationFn: () => apiRequest<Product>("/products", { method: "POST", body: { ...toBody(form), imageUrl: form.imageUrl || undefined }, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      setForm(EMPTY_PRODUCT_FORM);
    },
  });
  const updateMutation = useMutation({
    mutationFn: (id: string) => apiRequest<Product>(`/products/${id}`, { method: "PATCH", body: { ...toBody(editForm), imageUrl: editForm.imageUrl }, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      setEditingId(null);
    },
  });
  const toggleStatusMutation = useMutation({
    mutationFn: (product: Product) => apiRequest<Product>(`/products/${product.id}`, { method: "PATCH", body: { status: product.status === "active" ? "inactive" : "active" }, token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["products"] }),
  });

  const categoryName = (id: string): string => categories.find((c) => c.id === id)?.name ?? "—";

  return (
    <Card title="Products">
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          createMutation.mutate();
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Name</span>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Cheeseburger" required className={inputClass} />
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
          <span className="block text-sm font-medium text-slate-700">SKU</span>
          <input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} className={inputClass} />
        </label>
        <ImageUploadField token={token} name={form.name} imageUrl={form.imageUrl} onChange={(imageUrl) => setForm({ ...form, imageUrl })} />
        <button type="submit" disabled={createMutation.isPending || categories.length === 0} className={primaryButtonClass}>
          {createMutation.isPending ? "Adding…" : "Add product"}
        </button>
      </form>
      <ErrorNote error={createMutation.error} />
      {categories.length === 0 && <p className="mt-3 text-sm text-slate-500">Add a menu category above first — every product belongs to one.</p>}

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
              <th className="py-2 pr-4">Image</th>
              <th className="py-2 pr-4">Name</th>
              <th className="py-2 pr-4">Category</th>
              <th className="py-2 pr-4">SKU</th>
              <th className="py-2 pr-4">Status</th>
              <th className="py-2"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(productsQuery.data ?? []).map((product) =>
              editingId === product.id ? (
                <tr key={product.id}>
                  <td className="py-2 pr-4">
                    <ImageUploadField token={token} name={editForm.name} imageUrl={editForm.imageUrl} onChange={(imageUrl) => setEditForm({ ...editForm, imageUrl })} />
                  </td>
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
                    <input value={editForm.sku} onChange={(e) => setEditForm({ ...editForm, sku: e.target.value })} className={`${inputClass} w-24`} />
                  </td>
                  <td className="py-2 pr-4" colSpan={2}>
                    <button type="button" onClick={() => updateMutation.mutate(product.id)} disabled={updateMutation.isPending} className={secondaryButtonClass}>
                      Save
                    </button>
                    <button type="button" onClick={() => setEditingId(null)} className="ml-2 text-xs text-slate-500 hover:underline">
                      Cancel
                    </button>
                  </td>
                </tr>
              ) : (
                <tr key={product.id}>
                  <td className="py-2 pr-4">
                    {product.imageUrl ? (
                      <img src={product.imageUrl} alt="" className="h-10 w-10 rounded-md object-cover ring-1 ring-slate-200" />
                    ) : (
                      <div className="flex h-10 w-10 items-center justify-center rounded-md bg-slate-100 text-sm font-semibold text-slate-400">{product.name.charAt(0).toUpperCase()}</div>
                    )}
                  </td>
                  <td className="py-2 pr-4 font-medium text-slate-900">{product.name}</td>
                  <td className="py-2 pr-4 text-slate-600">{categoryName(product.categoryId)}</td>
                  <td className="py-2 pr-4 text-slate-600">{product.sku ?? "—"}</td>
                  <td className="py-2 pr-4">
                    <StatusBadge status={product.status} />
                  </td>
                  <td className="py-2 text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(product.id);
                        setEditForm({ name: product.name, categoryId: product.categoryId, sku: product.sku ?? "", imageUrl: product.imageUrl });
                      }}
                      className={secondaryButtonClass}
                    >
                      Edit
                    </button>
                    <button type="button" onClick={() => toggleStatusMutation.mutate(product)} disabled={toggleStatusMutation.isPending} className={`${secondaryButtonClass} ml-2`}>
                      {product.status === "active" ? "Deactivate" : "Activate"}
                    </button>
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
        {productsQuery.data?.length === 0 && <p className="py-4 text-sm text-slate-500">No products yet — add your first one above.</p>}
      </div>
    </Card>
  );
}

function ModifierGroupOptionsPanel({ token, group }: { token: string | null; group: ModifierGroup }): ReactElement {
  const queryClient = useQueryClient();
  const optionsQuery = useQuery({
    queryKey: ["modifier-options", group.id],
    queryFn: () => apiRequest<ModifierOption[]>(`/modifier-groups/${group.id}/options`, { token }),
    enabled: token !== null,
  });
  const [name, setName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");

  const createMutation = useMutation({
    mutationFn: () => apiRequest<ModifierOption>(`/modifier-groups/${group.id}/options`, { method: "POST", body: { name }, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["modifier-options", group.id] });
      setName("");
    },
  });
  const renameMutation = useMutation({
    mutationFn: (id: string) => apiRequest<ModifierOption>(`/modifier-groups/${group.id}/options/${id}`, { method: "PATCH", body: { name: editName }, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["modifier-options", group.id] });
      setEditingId(null);
    },
  });
  const toggleStatusMutation = useMutation({
    mutationFn: (option: ModifierOption) =>
      apiRequest<ModifierOption>(`/modifier-groups/${group.id}/options/${option.id}`, { method: "PATCH", body: { status: option.status === "active" ? "inactive" : "active" }, token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["modifier-options", group.id] }),
  });

  return (
    <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
      <p className="mb-3 text-sm font-semibold text-slate-700">Options for "{group.name}"</p>
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          createMutation.mutate();
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Option name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Extra cheese" required className={inputClass} />
        </label>
        <button type="submit" disabled={createMutation.isPending} className={primaryButtonClass}>
          {createMutation.isPending ? "Adding…" : "Add option"}
        </button>
      </form>
      <ErrorNote error={createMutation.error} />

      <ul className="-my-3 mt-4 divide-y divide-slate-200">
        {(optionsQuery.data ?? []).map((option) =>
          editingId === option.id ? (
            <li key={option.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
              <input value={editName} onChange={(e) => setEditName(e.target.value)} className={`${inputClass} flex-1`} />
              <button type="button" onClick={() => renameMutation.mutate(option.id)} disabled={renameMutation.isPending} className={secondaryButtonClass}>
                Save
              </button>
              <button type="button" onClick={() => setEditingId(null)} className="text-xs text-slate-500 hover:underline">
                Cancel
              </button>
            </li>
          ) : (
            <li key={option.id} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
              <p className="text-sm font-medium text-slate-900">{option.name}</p>
              <div className="flex items-center gap-3">
                <StatusBadge status={option.status} />
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(option.id);
                    setEditName(option.name);
                  }}
                  className={secondaryButtonClass}
                >
                  Edit
                </button>
                <button type="button" onClick={() => toggleStatusMutation.mutate(option)} disabled={toggleStatusMutation.isPending} className={secondaryButtonClass}>
                  {option.status === "active" ? "Deactivate" : "Activate"}
                </button>
              </div>
            </li>
          ),
        )}
        {optionsQuery.data?.length === 0 && <p className="py-3 text-sm text-slate-500">No options yet — add one above (e.g. Mild, Medium, Hot).</p>}
      </ul>
    </div>
  );
}

interface ModifierGroupFormState {
  name: string;
  minSelections: string;
  maxSelections: string;
}
const EMPTY_MODIFIER_GROUP_FORM: ModifierGroupFormState = { name: "", minSelections: "0", maxSelections: "" };

function ModifierGroupsSection({ token }: { token: string | null }): ReactElement {
  const queryClient = useQueryClient();
  const groupsQuery = useQuery({ queryKey: ["modifier-groups"], queryFn: () => apiRequest<ModifierGroup[]>("/modifier-groups", { token }), enabled: token !== null });
  const [form, setForm] = useState<ModifierGroupFormState>(EMPTY_MODIFIER_GROUP_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<ModifierGroupFormState>(EMPTY_MODIFIER_GROUP_FORM);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  function toBody(f: ModifierGroupFormState) {
    return { name: f.name, minSelections: Number(f.minSelections || 0), maxSelections: f.maxSelections ? Number(f.maxSelections) : undefined };
  }

  const createMutation = useMutation({
    mutationFn: () => apiRequest<ModifierGroup>("/modifier-groups", { method: "POST", body: toBody(form), token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["modifier-groups"] });
      setForm(EMPTY_MODIFIER_GROUP_FORM);
    },
  });
  const updateMutation = useMutation({
    mutationFn: (id: string) => apiRequest<ModifierGroup>(`/modifier-groups/${id}`, { method: "PATCH", body: toBody(editForm), token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["modifier-groups"] });
      setEditingId(null);
    },
  });
  const toggleStatusMutation = useMutation({
    mutationFn: (group: ModifierGroup) => apiRequest<ModifierGroup>(`/modifier-groups/${group.id}`, { method: "PATCH", body: { status: group.status === "active" ? "inactive" : "active" }, token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["modifier-groups"] }),
  });

  return (
    <Card title="Modifier groups">
      <p className="mb-4 text-sm text-slate-500">A group of choices attached to one or more products — e.g. "Spice Level" (Mild/Medium/Hot) or "Toppings" (Extra Cheese, Jalapeños). Min/max selections control whether it's required and how many can be picked.</p>
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          createMutation.mutate();
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Group name</span>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Spice Level" required className={inputClass} />
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Min selections</span>
          <input
            type="number"
            min={0}
            value={form.minSelections}
            onChange={(e) => setForm({ ...form, minSelections: e.target.value })}
            className={`${inputClass} w-24`}
          />
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Max selections</span>
          <input
            type="number"
            min={1}
            value={form.maxSelections}
            onChange={(e) => setForm({ ...form, maxSelections: e.target.value })}
            placeholder="Unlimited"
            className={`${inputClass} w-24`}
          />
        </label>
        <button type="submit" disabled={createMutation.isPending} className={primaryButtonClass}>
          {createMutation.isPending ? "Adding…" : "Add group"}
        </button>
      </form>
      <ErrorNote error={createMutation.error} />

      <ul className="-my-5 mt-4 divide-y divide-slate-100">
        {(groupsQuery.data ?? []).map((group) => (
          <li key={group.id} className="py-4 first:pt-0 last:pb-0">
            {editingId === group.id ? (
              <div className="flex flex-wrap items-center gap-3">
                <input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className={`${inputClass} flex-1`} />
                <input
                  type="number"
                  min={0}
                  value={editForm.minSelections}
                  onChange={(e) => setEditForm({ ...editForm, minSelections: e.target.value })}
                  className={`${inputClass} w-20`}
                />
                <input
                  type="number"
                  min={1}
                  value={editForm.maxSelections}
                  onChange={(e) => setEditForm({ ...editForm, maxSelections: e.target.value })}
                  placeholder="Unlimited"
                  className={`${inputClass} w-24`}
                />
                <button type="button" onClick={() => updateMutation.mutate(group.id)} disabled={updateMutation.isPending} className={secondaryButtonClass}>
                  Save
                </button>
                <button type="button" onClick={() => setEditingId(null)} className="text-xs text-slate-500 hover:underline">
                  Cancel
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="font-medium text-slate-900">{group.name}</p>
                  <p className="text-sm text-slate-500">
                    {group.minSelections === 0 ? "optional" : `required, min ${group.minSelections}`} · max {group.maxSelections ?? "unlimited"}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <StatusBadge status={group.status} />
                  <button type="button" onClick={() => setExpandedId(expandedId === group.id ? null : group.id)} className={secondaryButtonClass}>
                    {expandedId === group.id ? "Hide options" : "Manage options"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(group.id);
                      setEditForm({ name: group.name, minSelections: String(group.minSelections), maxSelections: group.maxSelections !== null ? String(group.maxSelections) : "" });
                    }}
                    className={secondaryButtonClass}
                  >
                    Edit
                  </button>
                  <button type="button" onClick={() => toggleStatusMutation.mutate(group)} disabled={toggleStatusMutation.isPending} className={secondaryButtonClass}>
                    {group.status === "active" ? "Deactivate" : "Activate"}
                  </button>
                </div>
              </div>
            )}
            {expandedId === group.id && <ModifierGroupOptionsPanel token={token} group={group} />}
          </li>
        ))}
        {groupsQuery.data?.length === 0 && <p className="py-4 text-sm text-slate-500">No modifier groups yet — add one above, then attach it to products below.</p>}
      </ul>
    </Card>
  );
}

interface VariantFormState {
  name: string;
  sku: string;
}
const EMPTY_VARIANT_FORM: VariantFormState = { name: "", sku: "" };

function ProductVariantsPanel({ token, product }: { token: string | null; product: Product }): ReactElement {
  const queryClient = useQueryClient();
  const variantsQuery = useQuery({
    queryKey: ["product-variants", product.id],
    queryFn: () => apiRequest<ProductVariant[]>(`/products/${product.id}/variants`, { token }),
    enabled: token !== null,
  });
  const [form, setForm] = useState<VariantFormState>(EMPTY_VARIANT_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<VariantFormState>(EMPTY_VARIANT_FORM);

  const createMutation = useMutation({
    mutationFn: () => apiRequest<ProductVariant>(`/products/${product.id}/variants`, { method: "POST", body: { name: form.name, sku: form.sku || undefined }, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["product-variants", product.id] });
      setForm(EMPTY_VARIANT_FORM);
    },
  });
  const updateMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest<ProductVariant>(`/products/${product.id}/variants/${id}`, { method: "PATCH", body: { name: editForm.name, sku: editForm.sku || undefined }, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["product-variants", product.id] });
      setEditingId(null);
    },
  });
  const toggleStatusMutation = useMutation({
    mutationFn: (variant: ProductVariant) =>
      apiRequest<ProductVariant>(`/products/${product.id}/variants/${variant.id}`, { method: "PATCH", body: { status: variant.status === "active" ? "inactive" : "active" }, token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["product-variants", product.id] }),
  });

  return (
    <div>
      <p className="mb-3 text-sm font-semibold text-slate-700">Size/variant options for "{product.name}"</p>
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          createMutation.mutate();
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Variant name</span>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Large" required className={inputClass} />
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">SKU</span>
          <input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} className={inputClass} />
        </label>
        <button type="submit" disabled={createMutation.isPending} className={primaryButtonClass}>
          {createMutation.isPending ? "Adding…" : "Add variant"}
        </button>
      </form>
      <ErrorNote error={createMutation.error} />

      <ul className="-my-3 mt-4 divide-y divide-slate-200">
        {(variantsQuery.data ?? []).map((variant) =>
          editingId === variant.id ? (
            <li key={variant.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
              <input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className={`${inputClass} flex-1`} />
              <input value={editForm.sku} onChange={(e) => setEditForm({ ...editForm, sku: e.target.value })} className={`${inputClass} w-24`} />
              <button type="button" onClick={() => updateMutation.mutate(variant.id)} disabled={updateMutation.isPending} className={secondaryButtonClass}>
                Save
              </button>
              <button type="button" onClick={() => setEditingId(null)} className="text-xs text-slate-500 hover:underline">
                Cancel
              </button>
            </li>
          ) : (
            <li key={variant.id} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
              <div>
                <p className="text-sm font-medium text-slate-900">{variant.name}</p>
                {variant.sku && <p className="text-xs text-slate-500">{variant.sku}</p>}
              </div>
              <div className="flex items-center gap-3">
                <StatusBadge status={variant.status} />
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(variant.id);
                    setEditForm({ name: variant.name, sku: variant.sku ?? "" });
                  }}
                  className={secondaryButtonClass}
                >
                  Edit
                </button>
                <button type="button" onClick={() => toggleStatusMutation.mutate(variant)} disabled={toggleStatusMutation.isPending} className={secondaryButtonClass}>
                  {variant.status === "active" ? "Deactivate" : "Activate"}
                </button>
              </div>
            </li>
          ),
        )}
        {variantsQuery.data?.length === 0 && <p className="py-3 text-sm text-slate-500">No size variants yet — most products don't need any (a plain product with its own price is enough).</p>}
      </ul>
    </div>
  );
}

function ProductModifierGroupsPanel({ token, product, allGroups }: { token: string | null; product: Product; allGroups: ModifierGroup[] }): ReactElement {
  const queryClient = useQueryClient();
  const attachedQuery = useQuery({
    queryKey: ["product-modifier-groups", product.id],
    queryFn: () => apiRequest<ProductModifierGroup[]>(`/products/${product.id}/modifier-groups`, { token }),
    enabled: token !== null,
  });

  const attachMutation = useMutation({
    mutationFn: (modifierGroupId: string) => apiRequest<ProductModifierGroup>(`/products/${product.id}/modifier-groups`, { method: "PUT", body: { modifierGroupId }, token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["product-modifier-groups", product.id] }),
  });
  const detachMutation = useMutation({
    mutationFn: (modifierGroupId: string) => apiRequest<{ detached: true }>(`/products/${product.id}/modifier-groups/${modifierGroupId}`, { method: "DELETE", token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["product-modifier-groups", product.id] }),
  });

  const attachedIds = new Set((attachedQuery.data ?? []).map((a) => a.modifierGroupId));

  return (
    <div className="mt-6 border-t border-slate-200 pt-4">
      <p className="mb-3 text-sm font-semibold text-slate-700">Modifier groups for "{product.name}"</p>
      {allGroups.length === 0 ? (
        <p className="text-sm text-slate-500">No modifier groups defined yet — add one in "Modifier groups" above first.</p>
      ) : (
        <ul className="-my-2 divide-y divide-slate-100">
          {allGroups.map((group) => {
            const attached = attachedIds.has(group.id);
            return (
              <li key={group.id} className="flex items-center justify-between gap-4 py-2">
                <p className="text-sm text-slate-900">{group.name}</p>
                <button
                  type="button"
                  onClick={() => (attached ? detachMutation.mutate(group.id) : attachMutation.mutate(group.id))}
                  disabled={attachMutation.isPending || detachMutation.isPending}
                  className={attached ? secondaryButtonClass : primaryButtonClass}
                >
                  {attached ? "Detach" : "Attach"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function ProductVariantsAndModifiersSection({ token, products, modifierGroups }: { token: string | null; products: Product[]; modifierGroups: ModifierGroup[] }): ReactElement {
  const [selectedProductId, setSelectedProductId] = useState("");
  const product = products.find((p) => p.id === selectedProductId) ?? null;

  return (
    <Card title="Product variants & modifiers">
      <label className="block space-y-1">
        <span className="block text-sm font-medium text-slate-700">Product</span>
        <select value={selectedProductId} onChange={(e) => setSelectedProductId(e.target.value)} className={inputClass}>
          <option value="">Select a product…</option>
          {products.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      {product ? (
        <div className="mt-4">
          <ProductVariantsPanel token={token} product={product} />
          <ProductModifierGroupsPanel token={token} product={product} allGroups={modifierGroups} />
        </div>
      ) : (
        <p className="mt-3 text-sm text-slate-500">Pick a product above to manage its size variants and attached modifier groups (e.g. a burger's "Spice Level" or a drink's "Size").</p>
      )}
    </Card>
  );
}

interface PriceableItem {
  kind: "product" | "variant" | "modifierOption";
  id: string;
  label: string;
}

function PriceListItemsSection({ token, priceList, priceableItems }: { token: string | null; priceList: PriceList; priceableItems: PriceableItem[] }): ReactElement {
  const queryClient = useQueryClient();
  const itemsQuery = useQuery({
    queryKey: ["price-list-items", priceList.id],
    queryFn: () => apiRequest<PriceListItem[]>(`/price-lists/${priceList.id}/items`, { token }),
    enabled: token !== null,
  });
  const [selectedKey, setSelectedKey] = useState("");
  const [price, setPrice] = useState("");

  const setPriceMutation = useMutation({
    mutationFn: () => {
      const selected = priceableItems.find((i) => `${i.kind}:${i.id}` === selectedKey);
      if (!selected) throw new ApiError(0, "Pick what you're pricing first.");
      const body =
        selected.kind === "product"
          ? { productId: selected.id, unitPriceMinor: majorToMinorString(price, priceList.currency) }
          : selected.kind === "variant"
            ? { variantId: selected.id, unitPriceMinor: majorToMinorString(price, priceList.currency) }
            : { modifierOptionId: selected.id, unitPriceMinor: majorToMinorString(price, priceList.currency) };
      return apiRequest<PriceListItem>(`/price-lists/${priceList.id}/items`, { method: "PUT", body, token });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["price-list-items", priceList.id] });
      setSelectedKey("");
      setPrice("");
    },
  });
  const removeMutation = useMutation({
    mutationFn: (itemId: string) => apiRequest<{ removed: true }>(`/price-lists/${priceList.id}/items/${itemId}`, { method: "DELETE", token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["price-list-items", priceList.id] }),
  });

  const itemLabel = (item: PriceListItem): string => {
    const id = item.productId ?? item.variantId ?? item.modifierOptionId;
    return priceableItems.find((i) => i.id === id)?.label ?? "—";
  };
  const productsGroup = priceableItems.filter((i) => i.kind === "product");
  const variantsGroup = priceableItems.filter((i) => i.kind === "variant");
  const modifierOptionsGroup = priceableItems.filter((i) => i.kind === "modifierOption");

  return (
    <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
      <p className="mb-3 text-sm font-semibold text-slate-700">Prices for "{priceList.name}"</p>
      {priceList.status !== "draft" && <p className="mb-3 text-xs text-slate-500">This list is {priceList.status} — publish a new version to change prices (price lists are append-only once published).</p>}

      {priceList.status === "draft" && (
        <>
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              setPriceMutation.mutate();
            }}
            className="flex flex-wrap items-end gap-3"
          >
            <label className="space-y-1">
              <span className="block text-sm font-medium text-slate-700">Price for</span>
              <select value={selectedKey} onChange={(e) => setSelectedKey(e.target.value)} required className={`${inputClass} min-w-48`}>
                <option value="">Select…</option>
                {productsGroup.length > 0 && (
                  <optgroup label="Products">
                    {productsGroup.map((i) => (
                      <option key={`${i.kind}:${i.id}`} value={`${i.kind}:${i.id}`}>
                        {i.label}
                      </option>
                    ))}
                  </optgroup>
                )}
                {variantsGroup.length > 0 && (
                  <optgroup label="Variants">
                    {variantsGroup.map((i) => (
                      <option key={`${i.kind}:${i.id}`} value={`${i.kind}:${i.id}`}>
                        {i.label}
                      </option>
                    ))}
                  </optgroup>
                )}
                {modifierOptionsGroup.length > 0 && (
                  <optgroup label="Modifier options">
                    {modifierOptionsGroup.map((i) => (
                      <option key={`${i.kind}:${i.id}`} value={`${i.kind}:${i.id}`}>
                        {i.label}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium text-slate-700">Price ({priceList.currency})</span>
              <input value={price} onChange={(e) => setPrice(e.target.value)} placeholder="250.00" required inputMode="decimal" className={`${inputClass} w-28`} />
            </label>
            <button type="submit" disabled={setPriceMutation.isPending} className={primaryButtonClass}>
              {setPriceMutation.isPending ? "Saving…" : "Set price"}
            </button>
          </form>
          <ErrorNote error={setPriceMutation.error} />
        </>
      )}

      <ul className="-my-3 mt-4 divide-y divide-slate-200">
        {(itemsQuery.data ?? []).map((item) => (
          <li key={item.id} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
            <p className="text-sm font-medium text-slate-900">{itemLabel(item)}</p>
            <div className="flex items-center gap-3">
              <p className="text-sm text-slate-600">
                {minorToMajorString(item.unitPriceMinor, priceList.currency)} {priceList.currency}
              </p>
              {priceList.status === "draft" && (
                <button type="button" onClick={() => removeMutation.mutate(item.id)} disabled={removeMutation.isPending} className={secondaryButtonClass}>
                  Remove
                </button>
              )}
            </div>
          </li>
        ))}
        {itemsQuery.data?.length === 0 && <p className="py-3 text-sm text-slate-500">No prices set yet.</p>}
      </ul>
    </div>
  );
}

interface PriceListFormState {
  name: string;
  currency: string;
  branchId: string;
  orderType: string;
}
const EMPTY_PRICE_LIST_FORM: PriceListFormState = { name: "", currency: DEFAULT_CURRENCY, branchId: "", orderType: "" };

function PriceListsSection({ token, branches, priceableItems }: { token: string | null; branches: Branch[]; priceableItems: PriceableItem[] }): ReactElement {
  const queryClient = useQueryClient();
  const priceListsQuery = useQuery({ queryKey: ["price-lists"], queryFn: () => apiRequest<PriceList[]>("/price-lists", { token }), enabled: token !== null });
  const [form, setForm] = useState<PriceListFormState>(EMPTY_PRICE_LIST_FORM);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest<PriceList>("/price-lists", {
        method: "POST",
        body: { name: form.name, currency: form.currency, branchId: form.branchId || undefined, orderType: form.orderType || undefined },
        token,
      }),
    onSuccess: (priceList) => {
      void queryClient.invalidateQueries({ queryKey: ["price-lists"] });
      setForm(EMPTY_PRICE_LIST_FORM);
      setExpandedId(priceList.id);
    },
  });
  const publishMutation = useMutation({
    mutationFn: (id: string) => apiRequest<PriceList>(`/price-lists/${id}/publish`, { method: "POST", token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["price-lists"] }),
  });
  const archiveMutation = useMutation({
    mutationFn: (id: string) => apiRequest<PriceList>(`/price-lists/${id}/archive`, { method: "POST", token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["price-lists"] }),
  });

  const branchName = (id: string | null): string => (id ? (branches.find((b) => b.id === id)?.name ?? "—") : "All branches");

  return (
    <Card title="Price lists">
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          createMutation.mutate();
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Name</span>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Standard menu" required className={inputClass} />
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Currency</span>
          <input value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })} required className={`${inputClass} w-20`} />
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Branch</span>
          <select value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })} className={inputClass}>
            <option value="">All branches</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-slate-700">Order type</span>
          <select value={form.orderType} onChange={(e) => setForm({ ...form, orderType: e.target.value })} className={inputClass}>
            <option value="">Any order type</option>
            {ORDER_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={createMutation.isPending} className={primaryButtonClass}>
          {createMutation.isPending ? "Creating…" : "Create price list"}
        </button>
      </form>
      <ErrorNote error={createMutation.error} />

      <ul className="-my-5 mt-4 divide-y divide-slate-100">
        {(priceListsQuery.data ?? []).map((priceList) => (
          <li key={priceList.id} className="py-4 first:pt-0 last:pb-0">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="font-medium text-slate-900">{priceList.name}</p>
                <p className="text-sm text-slate-500">
                  {branchName(priceList.branchId)} · {priceList.orderType ?? "any order type"} · v{priceList.version}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <StatusBadge status={priceList.status} />
                <button type="button" onClick={() => setExpandedId(expandedId === priceList.id ? null : priceList.id)} className={secondaryButtonClass}>
                  {expandedId === priceList.id ? "Hide prices" : "Manage prices"}
                </button>
                {priceList.status === "draft" && (
                  <button type="button" onClick={() => publishMutation.mutate(priceList.id)} disabled={publishMutation.isPending} className={primaryButtonClass}>
                    Publish
                  </button>
                )}
                {priceList.status === "published" && (
                  <button type="button" onClick={() => archiveMutation.mutate(priceList.id)} disabled={archiveMutation.isPending} className={secondaryButtonClass}>
                    Archive
                  </button>
                )}
              </div>
            </div>
            {expandedId === priceList.id && <PriceListItemsSection token={token} priceList={priceList} priceableItems={priceableItems} />}
          </li>
        ))}
        {priceListsQuery.data?.length === 0 && <p className="py-4 text-sm text-slate-500">No price lists yet — create one above, then set per-product prices before publishing it.</p>}
      </ul>
    </Card>
  );
}

/**
 * The sellable menu — categories, products, variants, modifier groups and
 * their prices (P2-01/P2-02/P2-04). Backend-only since those tasks shipped;
 * this is the first real UI for any of it, same reference pattern
 * InventoryCatalogPage already established for the raw-ingredient side of
 * the catalog. A variant or modifier option is only actually sellable once
 * it has its own price list item (a priced reference is exactly one of
 * productId/variantId/modifierOptionId — see price-lists.ts's own docs),
 * so the price list section's product picker is really a picker across all
 * three kinds, not products alone.
 */
export function MenuCatalogPage(): ReactElement {
  const session = useAuthStore((state) => state.session);
  const token = session?.accessToken ?? null;

  const branchesQuery = useQuery({ queryKey: ["branches"], queryFn: () => apiRequest<Branch[]>("/branches", { token }), enabled: token !== null });
  const categoriesQuery = useQuery({ queryKey: ["categories"], queryFn: () => apiRequest<Category[]>("/categories", { token }), enabled: token !== null });
  const productsQuery = useQuery({ queryKey: ["products", ""], queryFn: () => apiRequest<Product[]>("/products", { token }), enabled: token !== null });
  const modifierGroupsQuery = useQuery({ queryKey: ["modifier-groups"], queryFn: () => apiRequest<ModifierGroup[]>("/modifier-groups", { token }), enabled: token !== null });

  const products = productsQuery.data ?? [];
  const modifierGroups = modifierGroupsQuery.data ?? [];

  // Every variant/modifier option that can actually be sold needs its own
  // price list item (SetPriceListItemSchema takes exactly one of
  // productId/variantId/modifierOptionId) — so pricing them means knowing
  // every one of them up front, not just the currently-expanded product's.
  // There's no bulk "all variants"/"all options" endpoint, so this fans out
  // one request per product/group (fine at admin-screen scale) rather than
  // adding one to the backend just for this.
  const variantQueries = useQueries({
    queries: products.map((p) => ({
      queryKey: ["product-variants", p.id],
      queryFn: () => apiRequest<ProductVariant[]>(`/products/${p.id}/variants`, { token }),
      enabled: token !== null,
    })),
  });
  const modifierOptionQueries = useQueries({
    queries: modifierGroups.map((g) => ({
      queryKey: ["modifier-options", g.id],
      queryFn: () => apiRequest<ModifierOption[]>(`/modifier-groups/${g.id}/options`, { token }),
      enabled: token !== null,
    })),
  });

  const priceableItems: PriceableItem[] = [
    ...products.map((p): PriceableItem => ({ kind: "product", id: p.id, label: p.name })),
    ...products.flatMap((p, i): PriceableItem[] =>
      (variantQueries[i]?.data ?? []).map((v) => ({ kind: "variant" as const, id: v.id, label: `${p.name} — ${v.name}` })),
    ),
    ...modifierGroups.flatMap((g, i): PriceableItem[] =>
      (modifierOptionQueries[i]?.data ?? []).map((o) => ({ kind: "modifierOption" as const, id: o.id, label: `${g.name} — ${o.name}` })),
    ),
  ];

  return (
    <AppShell title="Menu">
      <div className="flex flex-col gap-6">
        <CategoriesSection token={token} />
        <ProductsSection token={token} categories={categoriesQuery.data ?? []} />
        <ModifierGroupsSection token={token} />
        <ProductVariantsAndModifiersSection token={token} products={products} modifierGroups={modifierGroups} />
        <PriceListsSection token={token} branches={branchesQuery.data ?? []} priceableItems={priceableItems} />
      </div>
    </AppShell>
  );
}
