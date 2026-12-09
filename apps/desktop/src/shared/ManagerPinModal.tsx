import { useEffect, useState, type FormEvent, type ReactElement } from "react";
import { listStaffOptions, type StaffOption } from "./auth-client.js";

export interface ManagerPinModalProps {
  /** What's being approved, shown in the modal's own heading — e.g.
   * "Approve discount". */
  title: string;
  error: string | null;
  submitting: boolean;
  onSubmit: (managerUserId: string, pin: string) => void;
  onCancel: () => void;
}

/**
 * P1-13: a reusable manager-PIN approval modal — the cashier stays logged
 * in at the terminal, and the approving manager just picks themselves and
 * enters their own PIN, same "approve in place" shape as the online
 * `/manager-pin/approve` endpoint. Reuses the exact same staff roster
 * StaffLoginGate already reads (`listStaffOptions`/`list_offline_staff`)
 * rather than a second staff-fetching path — this is a *different*
 * action from logging in (approving one sensitive action vs. who's
 * working this till), but the underlying synced data is the same.
 *
 * Deliberately has no "verify" round-trip of its own: the caller submits
 * `managerUserId`/`pin` straight into the real action it's retrying
 * (discount/void/refund), which does its own atomic PIN check — same
 * reasoning the online discount/void/refund endpoints already use
 * (submit the PIN *with* the action, not as a separate pre-approval
 * call), so there's no stale "already approved" window to reason about.
 */
export function ManagerPinModal({ title, error, submitting, onSubmit, onCancel }: ManagerPinModalProps): ReactElement {
  const [staffOptions, setStaffOptions] = useState<StaffOption[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [managerUserId, setManagerUserId] = useState("");
  const [pin, setPin] = useState("");

  useEffect(() => {
    let cancelled = false;
    listStaffOptions()
      .then((options) => {
        if (!cancelled) setStaffOptions(options);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : "Couldn't load the staff list.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!managerUserId || pin.length === 0) return;
    onSubmit(managerUserId, pin);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" role="dialog" aria-modal="true" aria-label={title}>
      <form onSubmit={handleSubmit} className="flex w-full max-w-xs flex-col gap-3 rounded-lg bg-white p-4 shadow-lg">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        {staffOptions === null ? (
          <p className="text-xs text-slate-500">Loading staff list…</p>
        ) : (
          <select
            value={managerUserId}
            onChange={(event) => setManagerUserId(event.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            disabled={submitting}
            autoFocus
          >
            <option value="">Select a manager…</option>
            {staffOptions.map((staff) => (
              <option key={staff.userId} value={staff.userId}>
                {staff.displayName}
              </option>
            ))}
          </select>
        )}
        <input
          value={pin}
          onChange={(event) => setPin(event.target.value)}
          type="password"
          inputMode="numeric"
          placeholder="Manager PIN"
          className="rounded-lg border border-slate-300 px-3 py-2 text-center text-lg tracking-widest"
          disabled={submitting}
        />
        <button
          type="submit"
          disabled={submitting || !managerUserId || pin.length === 0}
          className="rounded-lg bg-brand-purple px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {submitting ? "Checking…" : "Approve"}
        </button>
        <button type="button" onClick={onCancel} disabled={submitting} className="text-xs text-slate-500 hover:underline">
          Cancel
        </button>
        {(error ?? loadError) && <p className="text-xs text-red-600" role="alert">{error ?? loadError}</p>}
      </form>
    </div>
  );
}
