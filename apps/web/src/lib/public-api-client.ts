const API_PUBLIC_BASE_URL = import.meta.env.VITE_API_PUBLIC_URL ?? "http://localhost:3003";

export class PublicApiError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

interface PublicApiRequestOptions {
  method?: "GET" | "POST";
  body?: unknown;
}

/**
 * P4-03: a sibling to lib/api-client.ts, not a shared one — this talks to
 * api-public (the "QR ordering and public site" process, section 4),
 * never api-admin, and never sends a token: every page that uses this
 * (RestaurantSitePage, QrOrderPage) is reachable by anyone, logged in or not.
 */
export async function publicApiRequest<T>(path: string, options: PublicApiRequestOptions = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_PUBLIC_BASE_URL}${path}`, {
      method: options.method ?? "GET",
      headers: options.body !== undefined ? { "Content-Type": "application/json" } : {},
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new PublicApiError(0, "Couldn't reach the server. Check your connection and try again.");
  }

  const data: unknown = await response.json().catch(() => undefined);

  if (!response.ok) {
    throw new PublicApiError(response.status, extractErrorMessage(data));
  }
  return data as T;
}

function extractErrorMessage(data: unknown): string {
  if (typeof data === "object" && data !== null && "message" in data) {
    const message = (data as { message: unknown }).message;
    if (typeof message === "string") return message;
    if (Array.isArray(message)) return message.join(", ");
  }
  return "Something went wrong. Please try again.";
}
