import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState, type FormEvent, type ReactElement, type ReactNode } from "react";
import { listStaffOptions, pinLogin, type StaffOption } from "./auth-client.js";
import { useAuth } from "./auth-context.js";

type Status =
  | { kind: "loadingStaff" }
  | { kind: "loadFailed"; message: string }
  | { kind: "pickingStaff" }
  | { kind: "enteringPin"; staff: StaffOption; pinError: string | null }
  | { kind: "verifying"; staff: StaffOption };

/**
 * P4-02: gates a window's real content behind a staff member actually
 * being at this till right now — sits inside PairingGate (a device being
 * paired says nothing about who's using it). Shows the roster P1-27's
 * sync already downloads (list_offline_staff), then a PIN pad; on success
 * tries for a real JWT first and only falls back to the offline-only
 * check when there's genuinely no connection (see auth-client.ts's own
 * docs on why not for a wrong PIN).
 */
export function StaffLoginGate({ children }: { children: ReactNode }): ReactElement {
  const { auth, login } = useAuth();
  const [status, setStatus] = useState<Status>({ kind: "loadingStaff" });
  const [staffOptions, setStaffOptions] = useState<StaffOption[]>([]);
  const [pin, setPin] = useState("");

  useEffect(() => {
    if (auth) return;
    let cancelled = false;
    listStaffOptions()
      .then((options) => {
        if (cancelled) return;
        setStaffOptions(options);
        setStatus({ kind: "pickingStaff" });
      })
      .catch((error: unknown) => {
        if (!cancelled) setStatus({ kind: "loadFailed", message: error instanceof Error ? error.message : "Couldn't load the staff list." });
      });
    return () => {
      cancelled = true;
    };
  }, [auth]);

  if (auth) return <>{children}</>;

  async function handlePinSubmit(event: FormEvent<HTMLFormElement>, staff: StaffOption): Promise<void> {
    event.preventDefault();
    setStatus({ kind: "verifying", staff });
    try {
      const deviceToken = await invoke<string | null>("get_device_token");
      if (!deviceToken) {
        setStatus({ kind: "loadFailed", message: "This terminal isn't paired." });
        return;
      }
      const result = await pinLogin(deviceToken, staff.userId, pin);
      if (result.outcome === "online") {
        login({ staff: { userId: staff.userId, displayName: staff.displayName, roleKey: staff.roleKey }, accessToken: result.accessToken });
      } else if (result.outcome === "offline") {
        login({ staff: { userId: staff.userId, displayName: staff.displayName, roleKey: staff.roleKey }, accessToken: null });
      } else {
        setPin("");
        setStatus({ kind: "enteringPin", staff, pinError: result.message });
      }
    } catch (error) {
      setPin("");
      setStatus({ kind: "enteringPin", staff, pinError: error instanceof Error ? error.message : "Couldn't verify this PIN. Try again." });
    }
  }

  if (status.kind === "loadingStaff") {
    return <CenteredMessage>Loading staff list…</CenteredMessage>;
  }

  if (status.kind === "pickingStaff" || status.kind === "loadFailed") {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-50 px-6 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-purple text-xl font-bold text-white">M</span>
        <h1 className="text-xl font-semibold text-slate-900">Who's working this till?</h1>
        {staffOptions.length === 0 ? (
          <p className="max-w-sm text-sm text-slate-500">No staff found. Sync this terminal's menu once with an internet connection to download the staff list.</p>
        ) : (
          <div className="grid w-full max-w-sm grid-cols-2 gap-2">
            {staffOptions.map((staff) => (
              <button
                key={staff.userId}
                type="button"
                onClick={() => setStatus({ kind: "enteringPin", staff, pinError: null })}
                className="rounded-lg border border-slate-300 bg-white px-3 py-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                {staff.displayName}
              </button>
            ))}
          </div>
        )}
        {status.kind === "loadFailed" && <p className="max-w-sm text-xs text-red-600">{status.message}</p>}
      </div>
    );
  }

  const staff = status.staff;
  const pending = status.kind === "verifying";
  const pinError = status.kind === "enteringPin" ? status.pinError : null;
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-50 px-6 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-purple text-xl font-bold text-white">{staff.displayName.charAt(0).toUpperCase()}</span>
      <h1 className="text-xl font-semibold text-slate-900">{staff.displayName}</h1>
      <form onSubmit={(event) => handlePinSubmit(event, staff)} className="flex w-full max-w-xs flex-col gap-2">
        <input
          value={pin}
          onChange={(event) => setPin(event.target.value)}
          type="password"
          inputMode="numeric"
          placeholder="PIN"
          className="rounded-lg border border-slate-300 px-3 py-2 text-center text-lg tracking-widest"
          disabled={pending}
          autoFocus
        />
        <button type="submit" disabled={pending || pin.length === 0} className="rounded-lg bg-brand-purple px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {pending ? "Checking…" : "Log in"}
        </button>
        <button type="button" onClick={() => setStatus({ kind: "pickingStaff" })} className="text-xs text-slate-500 hover:underline">
          Not {staff.displayName}?
        </button>
        {pinError && <p className="text-xs text-red-600">{pinError}</p>}
      </form>
    </div>
  );
}

function CenteredMessage({ children }: { children: ReactNode }): ReactElement {
  return <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">{children}</div>;
}
