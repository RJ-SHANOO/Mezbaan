import { useState, type FormEvent, type ReactElement, type ReactNode } from "react";
import type { SignupResponse } from "@mezbaan/contracts";
import { apiRequest, ApiError } from "../lib/api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { navigate } from "../lib/router.js";

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * P1-15's own self-serve front door — OnboardingService.signup already did
 * everything a restaurant needs (tenant root, first branch, Owner account,
 * immediate login) from day one; this is the first screen that actually
 * lets a real restaurant reach it themselves; previously a dev/support team
 * member had to call POST /onboarding/signup directly on their behalf.
 */
export function SignupPage(): ReactElement {
  const setSession = useAuthStore((state) => state.setSession);
  const [restaurantName, setRestaurantName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [ownerDisplayName, setOwnerDisplayName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [firstBranchName, setFirstBranchName] = useState("Main Branch");
  const [timezone, setTimezone] = useState("Asia/Karachi");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  function handleNameChange(value: string): void {
    setRestaurantName(value);
    if (!slugEdited) setSlug(slugify(value));
  }

  async function handleSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      const response = await apiRequest<SignupResponse>("/onboarding/signup", {
        method: "POST",
        body: { restaurantName, slug, ownerEmail, ownerPassword, ownerDisplayName, firstBranchName, timezone },
      });
      setSession({ accessToken: response.accessToken, refreshToken: response.refreshToken, restaurantSlug: slug, isSuperAdmin: false });
      navigate("/branches");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-[#efeafb] via-slate-50 to-[#e4fbfb] px-4 py-10">
      <form onSubmit={handleSubmit} className="w-full max-w-sm space-y-4 rounded-xl border border-slate-100 bg-white p-7 shadow-sm">
        <div className="mb-2 flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-purple text-base font-bold text-white">M</span>
          <span className="text-lg font-bold text-brand-purple">Mezbaan</span>
        </div>
        <h1 className="text-sm font-medium text-slate-500">Set up your restaurant</h1>

        <Field label="Restaurant name">
          <input
            value={restaurantName}
            onChange={(e) => handleNameChange(e.target.value)}
            required
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple"
          />
        </Field>

        <Field label="Restaurant URL">
          <div className="flex items-center gap-1">
            <input
              value={slug}
              onChange={(e) => {
                setSlugEdited(true);
                setSlug(e.target.value);
              }}
              placeholder="your-restaurant"
              required
              minLength={3}
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              title="Lowercase letters, numbers and single hyphens"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple"
            />
          </div>
          <p className="text-xs text-slate-400">This is what you'll type to sign in later — lowercase letters, numbers and hyphens only.</p>
        </Field>

        <Field label="First branch name">
          <input
            value={firstBranchName}
            onChange={(e) => setFirstBranchName(e.target.value)}
            required
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple"
          />
        </Field>

        <Field label="Branch timezone">
          <input
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            required
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple"
          />
        </Field>

        <div className="border-t border-slate-100 pt-4">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Your account (Owner)</p>

          <Field label="Your name">
            <input
              value={ownerDisplayName}
              onChange={(e) => setOwnerDisplayName(e.target.value)}
              required
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple"
            />
          </Field>

          <div className="mt-3">
            <Field label="Email">
              <input
                type="email"
                value={ownerEmail}
                onChange={(e) => setOwnerEmail(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </Field>
          </div>

          <div className="mt-3">
            <Field label="Password">
              <input
                type="password"
                value={ownerPassword}
                onChange={(e) => setOwnerPassword(e.target.value)}
                required
                minLength={8}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </Field>
            <p className="mt-1 text-xs text-slate-400">At least 8 characters.</p>
          </div>
        </div>

        {error && <p className="text-sm text-brand-red">{error}</p>}

        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full rounded-lg bg-brand-purple px-3 py-2.5 text-sm font-medium text-white transition hover:bg-brand-purple-dark disabled:opacity-50"
        >
          {isSubmitting ? "Creating your account…" : "Create account"}
        </button>

        <p className="text-center text-xs text-slate-400">
          Already have an account?{" "}
          <button type="button" onClick={() => navigate("/login")} className="text-brand-purple hover:underline">
            Sign in
          </button>
        </p>
      </form>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium text-slate-700">{label}</span>
      {children}
    </label>
  );
}
