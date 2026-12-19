import { useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Branch, Device, DeviceType, PairingCodeResponse } from "@mezbaan/contracts";
import { apiRequest, ApiError } from "../lib/api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { AppShell } from "../components/AppShell.js";
import { Card } from "../components/Card.js";
import { StatCard } from "../components/StatCard.js";
import { CheckCircleIcon, KeyIcon, MonitorIcon, PauseCircleIcon } from "../components/icons.js";

const DEVICE_TYPE_LABELS: Record<DeviceType, string> = {
  pos_terminal: "POS terminal",
  kitchen_display: "Kitchen display",
  tablet: "Tablet",
  other: "Other",
};

export function DevicesPage(): ReactElement {
  const token = useAuthStore((state) => state.session?.accessToken ?? null);
  const queryClient = useQueryClient();

  const devicesQuery = useQuery({
    queryKey: ["devices"],
    queryFn: () => apiRequest<Device[]>("/devices", { token }),
    enabled: token !== null,
  });
  const branchesQuery = useQuery({
    queryKey: ["branches"],
    queryFn: () => apiRequest<Branch[]>("/branches", { token }),
    enabled: token !== null,
  });

  const branches = branchesQuery.data ?? [];
  const branchNameById = new Map(branches.map((branch) => [branch.id, branch.name]));

  const [label, setLabel] = useState("");
  const [deviceType, setDeviceType] = useState<DeviceType>("pos_terminal");
  const [branchId, setBranchId] = useState("");

  const createMutation = useMutation({
    mutationFn: (body: { label: string; deviceType: DeviceType; branchId: string }) =>
      apiRequest<Device>("/devices", { method: "POST", body, token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["devices"] });
      setLabel("");
    },
  });

  // Keyed by device id — a pairing code is only ever useful for the one device
  // it was just generated for, shown inline next to that row rather than in a
  // modal that would lose context of which terminal it belongs to.
  const [pairingCodes, setPairingCodes] = useState<Record<string, PairingCodeResponse>>({});
  const pairingCodeMutation = useMutation({
    mutationFn: (deviceId: string) => apiRequest<PairingCodeResponse>(`/devices/${deviceId}/pairing-code`, { method: "POST", token }),
  });

  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const revokeMutation = useMutation({
    mutationFn: (deviceId: string) => apiRequest<Device>(`/devices/${deviceId}/revoke`, { method: "POST", token }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["devices"] });
      setConfirmRevokeId(null);
    },
  });

  function handleCreate(event: FormEvent): void {
    event.preventDefault();
    if (!branchId) return;
    createMutation.mutate({ label, deviceType, branchId });
  }

  const devices = devicesQuery.data ?? [];
  const activeCount = devices.filter((d) => d.status === "active").length;
  const revokedCount = devices.length - activeCount;

  return (
    <AppShell title="Devices">
      {devicesQuery.data && (
        <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard label="Total terminals" value={devices.length} icon={<MonitorIcon className="h-5 w-5" />} tone="purple" />
          <StatCard label="Active" value={activeCount} icon={<CheckCircleIcon className="h-5 w-5" />} tone="green" />
          <StatCard label="Revoked" value={revokedCount} icon={<PauseCircleIcon className="h-5 w-5" />} tone="amber" />
        </div>
      )}

      <Card title="Add a terminal">
        <form onSubmit={handleCreate} className="flex flex-wrap items-end gap-3">
          <label className="space-y-1">
            <span className="block text-sm font-medium text-slate-700">Label</span>
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Front Counter"
              required
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple"
            />
          </label>
          <label className="space-y-1">
            <span className="block text-sm font-medium text-slate-700">Type</span>
            <select
              value={deviceType}
              onChange={(e) => setDeviceType(e.target.value as DeviceType)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple"
            >
              {(Object.entries(DEVICE_TYPE_LABELS) as [DeviceType, string][]).map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="block text-sm font-medium text-slate-700">Branch</span>
            <select
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              required
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple"
            >
              <option value="" disabled>
                Select a branch…
              </option>
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            disabled={createMutation.isPending || branches.length === 0}
            className="rounded-lg bg-brand-purple px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-purple-dark disabled:opacity-50"
          >
            {createMutation.isPending ? "Adding…" : "Add terminal"}
          </button>
        </form>
        {branches.length === 0 && !branchesQuery.isLoading && (
          <p className="mt-3 text-sm text-slate-500">Add a branch first (on the Branches page) before adding a terminal.</p>
        )}
        {createMutation.isError && (
          <p className="mt-3 text-sm text-brand-red">
            {createMutation.error instanceof ApiError ? createMutation.error.message : "Couldn't add that terminal."}
          </p>
        )}
      </Card>

      <div className="mt-6">
        {devicesQuery.isLoading && <p className="text-sm text-slate-500">Loading terminals…</p>}
        {devicesQuery.isError && (
          <p className="text-sm text-brand-red">
            {devicesQuery.error instanceof ApiError ? devicesQuery.error.message : "Couldn't load terminals."}
          </p>
        )}

        {devicesQuery.data && devices.length === 0 && (
          <Card>
            <p className="text-sm text-slate-500">No terminals yet — add one above, then pair it from the desktop app.</p>
          </Card>
        )}

        {devicesQuery.data && devices.length > 0 && (
          <Card>
            <ul className="-my-5 divide-y divide-slate-100">
              {devices.map((device) => {
                const pairingCode = pairingCodes[device.id];
                const isGeneratingThis = pairingCodeMutation.isPending && pairingCodeMutation.variables === device.id;
                return (
                  <li key={device.id} className="py-5 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="font-medium text-slate-900">{device.label}</p>
                        <p className="text-sm text-slate-500">
                          {branchNameById.get(device.branchId) ?? "Unknown branch"} · {DEVICE_TYPE_LABELS[device.deviceType]} · B{device.branchNumber}-T
                          {device.terminalNumber}
                        </p>
                        <p className="text-xs text-slate-400">{device.lastSeenAt ? `Last seen ${new Date(device.lastSeenAt).toLocaleString()}` : "Never connected"}</p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            device.status === "active" ? "bg-brand-green/10 text-brand-green" : "bg-slate-100 text-slate-500"
                          }`}
                        >
                          {device.status}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            pairingCodeMutation.mutate(device.id, {
                              onSuccess: (result) => setPairingCodes((prev) => ({ ...prev, [device.id]: result })),
                            });
                          }}
                          disabled={isGeneratingThis}
                          className="flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-brand-purple hover:text-brand-purple disabled:opacity-50"
                        >
                          <KeyIcon className="h-3.5 w-3.5" />
                          {isGeneratingThis ? "Generating…" : "Generate pairing code"}
                        </button>
                        {device.status === "active" &&
                          (confirmRevokeId === device.id ? (
                            <div className="flex items-center gap-2">
                              <span className="text-xs text-slate-500">Revoke this terminal?</span>
                              <button
                                type="button"
                                onClick={() => revokeMutation.mutate(device.id)}
                                disabled={revokeMutation.isPending}
                                className="rounded-lg bg-brand-red px-3 py-1.5 text-xs font-medium text-white transition hover:brightness-95 disabled:opacity-50"
                              >
                                {revokeMutation.isPending ? "Revoking…" : "Confirm"}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRevokeId(null)}
                                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-slate-400"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRevokeId(device.id)}
                              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-brand-red hover:text-brand-red"
                            >
                              Revoke
                            </button>
                          ))}
                      </div>
                    </div>
                    {pairingCode && (
                      <div className="mt-3 flex items-center justify-between gap-4 rounded-lg bg-brand-purple/5 p-3">
                        <div>
                          <p className="text-xs text-slate-500">
                            Enter this code on the terminal's desktop app. Valid until {new Date(pairingCode.expiresAt).toLocaleTimeString()} (15 minutes).
                          </p>
                          <p className="mt-1 break-all font-mono text-base font-semibold text-brand-purple">{pairingCode.pairingCode}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setPairingCodes((prev) => { const next = { ...prev }; delete next[device.id]; return next; })}
                          className="shrink-0 text-xs font-medium text-slate-400 hover:text-slate-600"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                    {pairingCodeMutation.isError && pairingCodeMutation.variables === device.id && (
                      <p className="mt-2 text-sm text-brand-red">
                        {pairingCodeMutation.error instanceof ApiError ? pairingCodeMutation.error.message : "Couldn't generate a pairing code."}
                      </p>
                    )}
                    {revokeMutation.isError && revokeMutation.variables === device.id && (
                      <p className="mt-2 text-sm text-brand-red">
                        {revokeMutation.error instanceof ApiError ? revokeMutation.error.message : "Couldn't revoke that terminal."}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
        )}
      </div>
    </AppShell>
  );
}
