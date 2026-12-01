import { useQuery } from "@tanstack/react-query";
import type { ReactElement } from "react";
import type { PublicRestaurantSite } from "@mezbaan/contracts";
import { ClockIcon, MailIcon } from "../components/icons.js";
import { PublicApiError, publicApiRequest } from "../lib/public-api-client.js";

/**
 * P4-03: section 4's "public site" audience — anyone, logged in or not,
 * deciding whether to visit a restaurant at all. A different page from
 * P4-01's QR ordering menu (that one needs a scanned table; this one
 * needs nothing but the restaurant's own slug, already public in every
 * login URL today).
 */
export function RestaurantSitePage({ slug }: { slug: string }): ReactElement {
  const siteQuery = useQuery({
    queryKey: ["public-site", slug],
    queryFn: () => publicApiRequest<PublicRestaurantSite>(`/website/${encodeURIComponent(slug)}`),
    retry: false,
  });

  if (siteQuery.isLoading) {
    return <CenteredMessage>Loading…</CenteredMessage>;
  }

  if (siteQuery.isError) {
    const message = siteQuery.error instanceof PublicApiError && siteQuery.error.statusCode === 404 ? "This restaurant doesn't have a public page yet." : "Couldn't load this page. Please try again.";
    return <CenteredMessage>{message}</CenteredMessage>;
  }

  const site = siteQuery.data;
  if (!site) return <CenteredMessage>This restaurant doesn't have a public page yet.</CenteredMessage>;

  return (
    <div className="min-h-screen bg-white">
      <div
        className="flex min-h-[320px] flex-col items-center justify-center gap-4 bg-gradient-to-b from-[#efeafb] to-[#e2daf7] px-6 py-16 text-center"
        style={site.coverImageUrl ? { backgroundImage: `url(${site.coverImageUrl})`, backgroundSize: "cover", backgroundPosition: "center" } : undefined}
      >
        {site.logoUrl ? (
          <img src={site.logoUrl} alt={site.name} className="h-20 w-20 rounded-2xl bg-white object-cover shadow-md" />
        ) : (
          <span className="flex h-20 w-20 items-center justify-center rounded-2xl bg-brand-purple text-3xl font-bold text-white shadow-md">{site.name.charAt(0).toUpperCase()}</span>
        )}
        <h1 className="text-3xl font-bold text-slate-900">{site.name}</h1>
        {site.tagline && <p className="max-w-xl text-lg text-slate-700">{site.tagline}</p>}
      </div>

      <div className="mx-auto max-w-3xl px-6 py-12">
        {site.description && (
          <section className="mb-10">
            <h2 className="mb-3 text-lg font-semibold text-slate-900">About</h2>
            <p className="whitespace-pre-line text-slate-600">{site.description}</p>
          </section>
        )}

        {site.branches.length > 0 && (
          <section className="mb-10">
            <h2 className="mb-3 text-lg font-semibold text-slate-900">Our Locations</h2>
            <ul className="space-y-2">
              {site.branches.map((branch) => (
                <li key={branch.id} className="rounded-lg border border-slate-200 px-4 py-3 text-slate-700">
                  {branch.name}
                </li>
              ))}
            </ul>
          </section>
        )}

        {(site.phone || site.email || site.openingHours) && (
          <section>
            <h2 className="mb-3 text-lg font-semibold text-slate-900">Contact</h2>
            <div className="space-y-2 text-slate-600">
              {site.phone && <p>{site.phone}</p>}
              {site.email && (
                <p className="flex items-center gap-2">
                  <MailIcon className="h-4 w-4" /> {site.email}
                </p>
              )}
              {site.openingHours && (
                <p className="flex items-start gap-2">
                  <ClockIcon className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="whitespace-pre-line">{site.openingHours}</span>
                </p>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function CenteredMessage({ children }: { children: ReactElement | string }): ReactElement {
  return <div className="flex min-h-screen items-center justify-center bg-white px-6 text-center text-sm text-slate-500">{children}</div>;
}
