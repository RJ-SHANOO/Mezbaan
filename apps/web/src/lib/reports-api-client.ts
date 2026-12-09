const API_REPORTS_BASE_URL = import.meta.env.VITE_API_REPORTS_URL ?? "http://localhost:3004";

export class ReportsApiError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * A sibling to lib/api-client.ts, not a shared one — this talks to
 * api-reports (section 4: "Reports"), a separately deployable process from
 * api-admin, so a slow or broken report can never hold up the rest of the
 * admin UI (CLAUDE.md's own failure-boundary table: "api-reports fails →
 * selling and stock continue; reports are delayed").
 */
export async function reportsApiRequest<T>(path: string, token: string | null): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_REPORTS_BASE_URL}${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  } catch {
    throw new ReportsApiError(0, "Couldn't reach the reports server. Check your connection and try again.");
  }

  const data: unknown = await response.json().catch(() => undefined);

  if (!response.ok) {
    const message = data && typeof data === "object" && "message" in data ? String((data as { message: unknown }).message) : "Something went wrong loading that report.";
    throw new ReportsApiError(response.status, Array.isArray((data as { message?: unknown })?.message) ? (data as { message: string[] }).message.join(", ") : message);
  }

  return data as T;
}
