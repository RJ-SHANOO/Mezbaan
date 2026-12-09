import { useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Supplier } from "@mezbaan/contracts";
import { apiRequest, ApiError } from "../lib/api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { AppShell } from "../components/AppShell.js";
import { Card } from "../components/Card.js";
import { StatCard } from "../components/StatCard.js";
import { CheckCircleIcon, PauseCircleIcon, TruckIcon } from "../components/icons.js";

export function SuppliersPage(): ReactElement {
  const session = useAuthStore((state) => state.session);
  const token = session?.accessToken ?? null;
  const queryClient = useQueryClient();

  const suppliersQuery = useQuery({
    queryKey: ["suppliers"],
    queryFn: () => apiRequest<Supplier[]>("/suppliers", { token }),
    enabled: token !== null,
  });

  const createMutation = useMutation({
    mutationFn: (body: { name: string; contactName?: string; phone?: string; email?: string; address?: string }) =>
      apiRequest<Supplier>("/suppliers", { method: "POST", body, token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["suppliers"] }),
  });

  const toggleStatusMutation = useMutation({
    mutationFn: (supplier: Supplier) =>
      apiRequest<Supplier>(`/suppliers/${supplier.id}`, {
        method: "PATCH",
        body: { status: supplier.status === "active" ? "inactive" : "active" },
        token,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["suppliers"] }),
  });

  const [name, setName] = useState("");
  const [contactName, setContactName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");

  function handleCreate(event: FormEvent): void {
    event.preventDefault();
    createMutation.mutate(
      {
        name,
        contactName: contactName || undefined,
        phone: phone || undefined,
        email: email || undefined,
      },
      {
        onSuccess: () => {
          setName("");
          setContactName("");
          setPhone("");
          setEmail("");
        },
      },
    );
  }

  const suppliers = suppliersQuery.data ?? [];
  const activeCount = suppliers.filter((s) => s.status === "active").length;
  const inactiveCount = suppliers.length - activeCount;

  return (
    <AppShell title="Suppliers">
      {suppliersQuery.data && (
        <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard label="Total suppliers" value={suppliers.length} icon={<TruckIcon className="h-5 w-5" />} tone="purple" />
          <StatCard label="Active" value={activeCount} icon={<CheckCircleIcon className="h-5 w-5" />} tone="green" />
          <StatCard label="Inactive" value={inactiveCount} icon={<PauseCircleIcon className="h-5 w-5" />} tone="amber" />
        </div>
      )}

      <Card title="Add a supplier">
        <form onSubmit={handleCreate} className="flex flex-wrap items-end gap-3">
          <label className="space-y-1">
            <span className="block text-sm font-medium text-slate-700">Supplier name</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple"
            />
          </label>
          <label className="space-y-1">
            <span className="block text-sm font-medium text-slate-700">Contact name</span>
            <input
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple"
            />
          </label>
          <label className="space-y-1">
            <span className="block text-sm font-medium text-slate-700">Phone</span>
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple"
            />
          </label>
          <label className="space-y-1">
            <span className="block text-sm font-medium text-slate-700">Email</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple"
            />
          </label>
          <button
            type="submit"
            disabled={createMutation.isPending}
            className="rounded-lg bg-brand-purple px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-purple-dark disabled:opacity-50"
          >
            {createMutation.isPending ? "Adding…" : "Add supplier"}
          </button>
        </form>
        {createMutation.isError && (
          <p className="mt-3 text-sm text-brand-red">
            {createMutation.error instanceof ApiError ? createMutation.error.message : "Couldn't add that supplier."}
          </p>
        )}
      </Card>

      <div className="mt-6">
        {suppliersQuery.isLoading && <p className="text-sm text-slate-500">Loading suppliers…</p>}
        {suppliersQuery.isError && (
          <p className="text-sm text-brand-red">
            {suppliersQuery.error instanceof ApiError ? suppliersQuery.error.message : "Couldn't load suppliers."}
          </p>
        )}

        {suppliersQuery.data && suppliers.length === 0 && (
          <Card>
            <p className="text-sm text-slate-500">No suppliers yet — add your first one above.</p>
          </Card>
        )}

        {suppliersQuery.data && suppliers.length > 0 && (
          <Card>
            <ul className="-my-5 divide-y divide-slate-100">
              {suppliers.map((supplier) => (
                <li key={supplier.id} className="flex items-center justify-between gap-4 py-4 first:pt-0 last:pb-0">
                  <div>
                    <p className="font-medium text-slate-900">{supplier.name}</p>
                    <p className="text-sm text-slate-500">
                      {[supplier.contactName, supplier.phone, supplier.email].filter(Boolean).join(" · ") || "No contact details"}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        supplier.status === "active" ? "bg-brand-green/10 text-brand-green" : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {supplier.status}
                    </span>
                    <button
                      type="button"
                      onClick={() => toggleStatusMutation.mutate(supplier)}
                      disabled={toggleStatusMutation.isPending}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-brand-purple hover:text-brand-purple disabled:opacity-50"
                    >
                      {supplier.status === "active" ? "Deactivate" : "Activate"}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </AppShell>
  );
}
