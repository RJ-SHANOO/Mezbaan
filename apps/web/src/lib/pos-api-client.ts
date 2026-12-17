import { ApiError } from "./api-client.js";

const API_POS_BASE_URL = import.meta.env.VITE_API_POS_URL ?? "http://localhost:3001";

interface PosApiRequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  token?: string | null;
}

/**
 * A sibling to lib/api-client.ts, not a shared one — this talks to api-pos
 * (section 4: "POS and sync API"), a separately deployable process from
 * api-admin. Orders, order items, discounts, voids, refunds, invoices and
 * payments all live there (CLAUDE.md's failure-boundary table: "api-admin
 * fails → POS and sync continue"), so the admin web app's order-oversight
 * screens must reach api-pos directly rather than through api-admin.
 */
export async function posApiRequest<T>(path: string, options: PosApiRequestOptions = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_POS_BASE_URL}${path}`, {
      method: options.method ?? "GET",
      headers: {
        // Fastify rejects a request with this header set but an empty body
        // ("Body cannot be empty when content-type is set to 'application/json'") —
        // only send it when there's actually a body, e.g. a bodyless DELETE.
        ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, "Couldn't reach the POS server. Check your connection and try again.");
  }

  const data: unknown = await response.json().catch(() => undefined);

  if (!response.ok) {
    throw new ApiError(response.status, extractErrorMessage(data));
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
