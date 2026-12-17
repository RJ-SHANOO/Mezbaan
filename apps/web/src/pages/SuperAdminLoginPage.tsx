import { useState, type FormEvent, type ReactElement } from "react";
import type { LoginResponse } from "@mezbaan/contracts";
import { apiRequest, ApiError } from "../lib/api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { navigate } from "../lib/router.js";

/** The dedicated "platform-admin" restaurant row every Super Admin account
 * lives under (packages/nest-core/src/scripts/create-super-admin.ts) — not
 * a restaurant a Super Admin ever actually operates, so this form never
 * asks for it the way the normal LoginPage asks every tenant user for
 * theirs. */
const PLATFORM_RESTAURANT_SLUG = "platform-admin";

export function SuperAdminLoginPage(): ReactElement {
  const setSession = useAuthStore((state) => state.setSession);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      const response = await apiRequest<LoginResponse>("/auth/login", {
        method: "POST",
        body: { restaurantSlug: PLATFORM_RESTAURANT_SLUG, email, password },
      });
      setSession({ accessToken: response.accessToken, refreshToken: response.refreshToken, restaurantSlug: PLATFORM_RESTAURANT_SLUG, isSuperAdmin: true });
      navigate("/super-admin");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 px-4">
      <form onSubmit={handleSubmit} className="w-full max-w-sm space-y-4 rounded-xl border border-slate-700 bg-slate-800 p-7 shadow-sm">
        <div className="mb-2 flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-purple text-base font-bold text-white">M</span>
          <span className="text-lg font-bold text-white">Mezbaan</span>
        </div>
        <h1 className="text-sm font-medium text-slate-400">Super Admin sign in</h1>

        <label className="block space-y-1">
          <span className="text-sm font-medium text-slate-200">Email</span>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            className="w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple"
          />
        </label>

        <label className="block space-y-1">
          <span className="text-sm font-medium text-slate-200">Password</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            className="w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple"
          />
        </label>

        {error && <p className="text-sm text-brand-red">{error}</p>}

        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full rounded-lg bg-brand-purple px-3 py-2.5 text-sm font-medium text-white transition hover:bg-brand-purple-dark disabled:opacity-50"
        >
          {isSubmitting ? "Signing in…" : "Sign in"}
        </button>

        <p className="text-center text-xs text-slate-500">
          <button type="button" onClick={() => navigate("/login")} className="hover:underline">
            Back to restaurant sign in
          </button>
        </p>
      </form>
    </div>
  );
}
