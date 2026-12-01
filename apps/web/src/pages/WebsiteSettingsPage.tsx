import { useEffect, useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { WebsiteSettings } from "@mezbaan/contracts";
import { apiRequest, ApiError } from "../lib/api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { AppShell } from "../components/AppShell.js";
import { Card } from "../components/Card.js";

const FIELD_CLASS = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple";

export function WebsiteSettingsPage(): ReactElement {
  const session = useAuthStore((state) => state.session);
  const token = session?.accessToken ?? null;

  const settingsQuery = useQuery({
    queryKey: ["website-settings"],
    queryFn: () => apiRequest<WebsiteSettings>("/website-settings", { token }),
    enabled: token !== null,
  });

  const [form, setForm] = useState({ tagline: "", description: "", logoUrl: "", coverImageUrl: "", phone: "", email: "", openingHours: "", isPublished: false });
  const [loadedOnce, setLoadedOnce] = useState(false);

  useEffect(() => {
    if (!settingsQuery.data || loadedOnce) return;
    const s = settingsQuery.data;
    setForm({
      tagline: s.tagline ?? "",
      description: s.description ?? "",
      logoUrl: s.logoUrl ?? "",
      coverImageUrl: s.coverImageUrl ?? "",
      phone: s.phone ?? "",
      email: s.email ?? "",
      openingHours: s.openingHours ?? "",
      isPublished: s.isPublished,
    });
    setLoadedOnce(true);
  }, [settingsQuery.data, loadedOnce]);

  const saveMutation = useMutation({
    mutationFn: () =>
      apiRequest<WebsiteSettings>("/website-settings", {
        method: "PATCH",
        token,
        body: {
          tagline: form.tagline || null,
          description: form.description || null,
          logoUrl: form.logoUrl || null,
          coverImageUrl: form.coverImageUrl || null,
          phone: form.phone || null,
          email: form.email || null,
          openingHours: form.openingHours || null,
          isPublished: form.isPublished,
        },
      }),
  });

  function handleSave(event: FormEvent): void {
    event.preventDefault();
    saveMutation.mutate();
  }

  const publicUrl = session ? `${window.location.origin}/r/${session.restaurantSlug}` : "";

  return (
    <AppShell title="Website">
      <Card title="Public page">
        {settingsQuery.isLoading && <p className="text-sm text-slate-500">Loading…</p>}
        {settingsQuery.isError && (
          <p className="text-sm text-brand-red">{settingsQuery.error instanceof ApiError ? settingsQuery.error.message : "Couldn't load your website settings."}</p>
        )}

        {settingsQuery.data && (
          <form onSubmit={handleSave} className="space-y-4">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={form.isPublished} onChange={(e) => setForm({ ...form, isPublished: e.target.checked })} className="h-4 w-4 rounded border-slate-300 text-brand-purple" />
              <span className="text-sm font-medium text-slate-700">Publish this page</span>
            </label>
            {form.isPublished && (
              <p className="text-xs text-slate-500">
                Live at{" "}
                <a href={publicUrl} target="_blank" rel="noreferrer" className="text-brand-purple hover:underline">
                  {publicUrl}
                </a>
              </p>
            )}

            <label className="block space-y-1">
              <span className="text-sm font-medium text-slate-700">Tagline</span>
              <input value={form.tagline} onChange={(e) => setForm({ ...form, tagline: e.target.value })} maxLength={200} className={FIELD_CLASS} placeholder="A short line under your name" />
            </label>

            <label className="block space-y-1">
              <span className="text-sm font-medium text-slate-700">Description</span>
              <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={4} maxLength={5000} className={FIELD_CLASS} placeholder="Tell visitors about your restaurant" />
            </label>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-sm font-medium text-slate-700">Logo URL</span>
                <input value={form.logoUrl} onChange={(e) => setForm({ ...form, logoUrl: e.target.value })} className={FIELD_CLASS} placeholder="https://…" />
              </label>
              <label className="block space-y-1">
                <span className="text-sm font-medium text-slate-700">Cover image URL</span>
                <input value={form.coverImageUrl} onChange={(e) => setForm({ ...form, coverImageUrl: e.target.value })} className={FIELD_CLASS} placeholder="https://…" />
              </label>
              <label className="block space-y-1">
                <span className="text-sm font-medium text-slate-700">Phone</span>
                <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} maxLength={40} className={FIELD_CLASS} />
              </label>
              <label className="block space-y-1">
                <span className="text-sm font-medium text-slate-700">Email</span>
                <input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} type="email" className={FIELD_CLASS} />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-sm font-medium text-slate-700">Opening hours</span>
              <textarea value={form.openingHours} onChange={(e) => setForm({ ...form, openingHours: e.target.value })} rows={3} maxLength={2000} className={FIELD_CLASS} placeholder={"Mon–Fri: 11am – 11pm\nSat–Sun: 12pm – 12am"} />
            </label>

            <button type="submit" disabled={saveMutation.isPending} className="rounded-lg bg-brand-purple px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-purple-dark disabled:opacity-50">
              {saveMutation.isPending ? "Saving…" : "Save changes"}
            </button>
            {saveMutation.isError && (
              <p className="text-sm text-brand-red">{saveMutation.error instanceof ApiError ? saveMutation.error.message : "Couldn't save your changes."}</p>
            )}
            {saveMutation.isSuccess && <p className="text-sm text-brand-green">Saved.</p>}
          </form>
        )}
      </Card>
    </AppShell>
  );
}
