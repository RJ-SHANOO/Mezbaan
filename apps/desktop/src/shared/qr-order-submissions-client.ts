import { QrOrderSubmissionSchema, type QrOrderSubmission } from "@mezbaan/contracts";
import { apiRequest } from "./api-client.js";

export async function listQrOrderSubmissions(accessToken: string, status?: "pending" | "approved" | "rejected"): Promise<QrOrderSubmission[]> {
  const query = status ? `?status=${status}` : "";
  return QrOrderSubmissionSchema.array().parse(await apiRequest(`/qr-order-submissions${query}`, { accessToken }));
}

export async function approveQrOrderSubmission(accessToken: string, id: string): Promise<QrOrderSubmission> {
  return QrOrderSubmissionSchema.parse(await apiRequest(`/qr-order-submissions/${id}/approve`, { method: "POST", accessToken }));
}

export async function rejectQrOrderSubmission(accessToken: string, id: string, reason?: string): Promise<QrOrderSubmission> {
  return QrOrderSubmissionSchema.parse(await apiRequest(`/qr-order-submissions/${id}/reject`, { method: "POST", accessToken, body: reason ? { reason } : {} }));
}
