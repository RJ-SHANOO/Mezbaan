import { useEffect, useState } from "react";

/**
 * A hand-rolled router instead of adding react-router-dom: this app only needs a
 * handful of paths (login, branches, staff, accept-invite), and accept-invite must
 * work as a real bookmarkable/emailable URL (`/accept-invite?token=...`), so *some*
 * path-based routing is necessary — not just nice-to-have. If a later module needs
 * nested routes, params, or guards beyond what this provides, that's the point to
 * reconsider adding a real router rather than growing this file indefinitely.
 */
export function navigate(path: string): void {
  window.history.pushState({}, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export function useRoute(): { path: string; searchParams: URLSearchParams } {
  const [path, setPath] = useState(window.location.pathname);

  useEffect(() => {
    const onPopState = (): void => setPath(window.location.pathname);
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  return { path, searchParams: new URLSearchParams(window.location.search) };
}

/**
 * P4-03: the one param this router needs — a restaurant's public site at
 * `/r/<slug>`. Deliberately not a general param-matching system (this
 * file's own docs already say to reach for a real router once more than
 * one module needs that); just enough to pull `slug` back out of a path
 * this shape, or `null` for anything else.
 */
export function matchPublicSitePath(path: string): string | null {
  const match = /^\/r\/([^/]+)\/?$/.exec(path);
  return match ? decodeURIComponent(match[1]!) : null;
}

/**
 * P4-01/P4-02: the customer's own entry point after scanning a table's QR
 * code — `/order/<qrToken>`, the same "just enough to pull one param back
 * out" shape as matchPublicSitePath above, not a general param matcher.
 */
export function matchQrOrderPath(path: string): string | null {
  const match = /^\/order\/([^/]+)\/?$/.exec(path);
  return match ? decodeURIComponent(match[1]!) : null;
}
