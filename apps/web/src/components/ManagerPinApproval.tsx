import { useState, type ReactElement } from "react";
import type { User } from "@mezbaan/contracts";

const inputClass = "rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple";
const primaryButtonClass = "rounded-lg bg-brand-purple px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-purple-dark disabled:opacity-50";

/**
 * Inline manager-PIN approval — the web-admin counterpart to the desktop
 * app's ManagerPinModal (apps/desktop/src/shared/ManagerPinModal.tsx).
 * Every sensitive-action endpoint this project builds server-side
 * (discounts, voids, refunds, purchase order approval, stock count
 * variance, wastage) takes the same {managerUserId, managerPin} shape and
 * returns the same "wrong PIN, no PIN, or missing permission all look the
 * same" denial — this is the one place that UI lives, reused everywhere a
 * page needs it rather than rebuilt per screen.
 */
export function ManagerPinApproval({
  users,
  onApprove,
  pending,
  error,
}: {
  users: User[];
  onApprove: (managerUserId: string, managerPin: string) => void;
  pending: boolean;
  error?: string | null;
}): ReactElement {
  const [managerUserId, setManagerUserId] = useState("");
  const [managerPin, setManagerPin] = useState("");

  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <label className="space-y-1">
        <span className="block text-xs font-medium text-slate-700">Manager</span>
        <select value={managerUserId} onChange={(e) => setManagerUserId(e.target.value)} className={inputClass}>
          <option value="">Select…</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.displayName}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1">
        <span className="block text-xs font-medium text-slate-700">PIN</span>
        <input value={managerPin} onChange={(e) => setManagerPin(e.target.value)} type="password" inputMode="numeric" className={`${inputClass} w-28`} />
      </label>
      <button
        type="button"
        disabled={pending || managerUserId === "" || managerPin === ""}
        onClick={() => onApprove(managerUserId, managerPin)}
        className={primaryButtonClass}
      >
        {pending ? "Approving…" : "Approve"}
      </button>
      {error && <p className="w-full text-xs text-brand-red">{error}</p>}
    </div>
  );
}
