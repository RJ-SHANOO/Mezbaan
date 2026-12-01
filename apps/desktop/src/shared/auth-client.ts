import { invoke } from "@tauri-apps/api/core";
import { LoginResponseSchema } from "@mezbaan/contracts";
import { apiRequest, ApiError } from "./api-client.js";

export interface StaffOption {
  userId: string;
  displayName: string;
  roleKey: string;
}

/** P4-02: the staff picker's own list — reads the same `offline_staff` rows
 * P1-27b already syncs down for offline PIN verification, so there's
 * nothing new to sync just to populate this screen. */
export async function listStaffOptions(): Promise<StaffOption[]> {
  const rows = await invoke<{ userId: string; displayName: string; roleKey: string }[]>("list_offline_staff");
  return rows.map((row) => ({ userId: row.userId, displayName: row.displayName, roleKey: row.roleKey }));
}

export type PinLoginResult =
  | { outcome: "online"; accessToken: string; refreshToken: string }
  | { outcome: "offline" }
  | { outcome: "denied"; message: string }
  | { outcome: "locked"; message: string };

/**
 * Tries a real online login first (gets a JWT, so the review-queue screens
 * work this session) and only falls back to the offline-only check
 * (P1-27b, no JWT) when the attempt failed because there's no connection
 * at all — never for a wrong PIN or a lockout, which are real denials the
 * offline cache would just repeat with no better answer (rule 14's
 * fallback is for connectivity failures, not credential failures).
 */
export async function pinLogin(deviceToken: string, userId: string, pin: string): Promise<PinLoginResult> {
  try {
    const response = LoginResponseSchema.parse(await apiRequest("/auth/pin-login", { method: "POST", deviceToken, body: { userId, pin } }));
    return { outcome: "online", accessToken: response.accessToken, refreshToken: response.refreshToken };
  } catch (error) {
    if (error instanceof ApiError && error.statusCode === 0) {
      return verifyOffline(userId, pin);
    }
    if (error instanceof ApiError) {
      return { outcome: "denied", message: error.message };
    }
    throw error;
  }
}

async function verifyOffline(userId: string, pin: string): Promise<PinLoginResult> {
  const result = await invoke<"approved" | "denied" | "locked">("verify_offline_pin", { userId, pin });
  if (result === "approved") return { outcome: "offline" };
  if (result === "locked") return { outcome: "locked", message: "This PIN is temporarily locked after too many failed attempts." };
  return { outcome: "denied", message: "Invalid PIN." };
}
