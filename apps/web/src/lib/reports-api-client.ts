const API_REPORTS_BASE_URL = import.meta.env.VITE_API_REPORTS_URL ?? "http://localhost:3004";

export class ReportsApiError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

interface ReportsApiRequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
}

/**
 * A sibling to lib/api-client.ts, not a shared one — this talks to
 * api-reports (section 4: "Reports"), a separately deployable process from
 * api-admin, so a slow or broken report can never hold up the rest of the
 * admin UI (CLAUDE.md's own failure-boundary table: "api-reports fails →
 * selling and stock continue; reports are delayed"). `token` stayed a plain
 * positional param through every GET-only caller; P4-09's scheduled-export
 * CRUD is this client's first non-GET caller, hence the options object.
 */
export async function reportsApiRequest<T>(path: string, token: string | null, options: ReportsApiRequestOptions = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_REPORTS_BASE_URL}${path}`, {
      method: options.method ?? "GET",
      headers: {
        ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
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
