import { useEffect, useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Branch, DiningTable, Floor, TableStatus } from "@mezbaan/contracts";
import { apiRequest, ApiError } from "../lib/api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { AppShell } from "../components/AppShell.js";
import { Card } from "../components/Card.js";
import { StatCard } from "../components/StatCard.js";
import { TableGridIcon, UsersIcon } from "../components/icons.js";

const STATUS_STYLE: Record<TableStatus, string> = {
  available: "bg-brand-green/10 text-brand-green",
  occupied: "bg-brand-red/10 text-brand-red",
  reserved: "bg-brand-amber/15 text-brand-amber",
  cleaning: "bg-brand-blue/10 text-brand-blue",
  out_of_service: "bg-slate-100 text-slate-500",
};

export function TablesPage(): ReactElement {
  const token = useAuthStore((state) => state.session?.accessToken ?? null);
  const queryClient = useQueryClient();

  const branchesQuery = useQuery({
    queryKey: ["branches"],
    queryFn: () => apiRequest<Branch[]>("/branches", { token }),
    enabled: token !== null,
  });

  const [branchId, setBranchId] = useState<string | null>(null);
  useEffect(() => {
    if (branchId === null && branchesQuery.data && branchesQuery.data.length > 0) {
      setBranchId(branchesQuery.data[0]!.id);
    }
  }, [branchId, branchesQuery.data]);

  const floorsQuery = useQuery({
    queryKey: ["floors", branchId],
    queryFn: () => apiRequest<Floor[]>(`/floors?branchId=${branchId}`, { token }),
    enabled: token !== null && branchId !== null,
  });
  const tablesQuery = useQuery({
    queryKey: ["tables", branchId],
    queryFn: () => apiRequest<DiningTable[]>(`/tables?branchId=${branchId}`, { token }),
    enabled: token !== null && branchId !== null,
  });

  const createFloorMutation = useMutation({
    mutationFn: (body: { branchId: string; name: string }) => apiRequest<Floor>("/floors", { method: "POST", body, token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["floors", branchId] }),
  });

  const createTableMutation = useMutation({
    mutationFn: (body: { floorId: string; name: string; seatCount: number }) =>
      apiRequest<DiningTable>("/tables", { method: "POST", body, token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["tables", branchId] }),
  });

  const [floorName, setFloorName] = useState("");
  const [tableNumber, setTableNumber] = useState("");
  const [seatCount, setSeatCount] = useState(2);
  const [selectedFloorId, setSelectedFloorId] = useState("");

  const floors = floorsQuery.data ?? [];
  useEffect(() => {
    if (floors.length > 0 && !floors.some((f) => f.id === selectedFloorId)) {
      setSelectedFloorId(floors[0]!.id);
    }
    if (floors.length === 0) {
      setSelectedFloorId("");
    }
  }, [floors, selectedFloorId]);

  function handleCreateFloor(event: FormEvent): void {
    event.preventDefault();
    if (branchId === null) return;
    createFloorMutation.mutate({ branchId, name: floorName }, { onSuccess: () => setFloorName("") });
  }

  function handleCreateTable(event: FormEvent): void {
    event.preventDefault();
    if (selectedFloorId === "") return;
    createTableMutation.mutate(
      { floorId: selectedFloorId, name: tableNumber, seatCount },
      { onSuccess: () => setTableNumber("") },
    );
  }

  const tables = tablesQuery.data ?? [];
  const occupiedCount = tables.filter((t) => t.status === "occupied").length;
  const floorNameById = new Map(floors.map((f) => [f.id, f.name]));

  return (
    <AppShell title="Tables">
      {branchesQuery.data && branchesQuery.data.length > 1 && (
        <div className="mb-6">
          <label className="space-y-1">
            <span className="block text-sm font-medium text-slate-700">Branch</span>
            <select
              value={branchId ?? ""}
              onChange={(e) => setBranchId(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple"
            >
              {branchesQuery.data.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {branchesQuery.data && branchesQuery.data.length === 0 && (
        <Card>
          <p className="text-sm text-slate-500">Add a branch first before setting up tables.</p>
        </Card>
      )}

      {branchId !== null && (
        <>
          {tablesQuery.data && (
            <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <StatCard label="Total tables" value={tables.length} icon={<TableGridIcon className="h-5 w-5" />} tone="purple" />
              <StatCard label="Occupied" value={occupiedCount} icon={<UsersIcon className="h-5 w-5" />} tone="red" />
              <StatCard label="Floors" value={floors.length} icon={<TableGridIcon className="h-5 w-5" />} tone="teal" />
            </div>
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card title="Add a floor">
              <form onSubmit={handleCreateFloor} className="flex flex-wrap items-end gap-3">
                <label className="space-y-1">
                  <span className="block text-sm font-medium text-slate-700">Floor name</span>
                  <input
                    value={floorName}
                    onChange={(e) => setFloorName(e.target.value)}
                    required
                    placeholder="e.g. Ground Floor"
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple"
                  />
                </label>
                <button
                  type="submit"
                  disabled={createFloorMutation.isPending}
                  className="rounded-lg bg-brand-purple px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-purple-dark disabled:opacity-50"
                >
                  {createFloorMutation.isPending ? "Adding…" : "Add floor"}
                </button>
              </form>
              {createFloorMutation.isError && (
                <p className="mt-3 text-sm text-brand-red">
                  {createFloorMutation.error instanceof ApiError ? createFloorMutation.error.message : "Couldn't add that floor."}
                </p>
              )}
            </Card>

            <Card title="Add a table">
              {floors.length === 0 ? (
                <p className="text-sm text-slate-500">Add a floor first before adding a table.</p>
              ) : (
                <form onSubmit={handleCreateTable} className="flex flex-wrap items-end gap-3">
                  <label className="space-y-1">
                    <span className="block text-sm font-medium text-slate-700">Floor</span>
                    <select
                      value={selectedFloorId}
                      onChange={(e) => setSelectedFloorId(e.target.value)}
                      className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple"
                    >
                      {floors.map((floor) => (
                        <option key={floor.id} value={floor.id}>
                          {floor.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="block text-sm font-medium text-slate-700">Table number</span>
                    <input
                      value={tableNumber}
                      onChange={(e) => setTableNumber(e.target.value)}
                      required
                      placeholder="e.g. T1"
                      className="w-24 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-sm font-medium text-slate-700">Seats</span>
                    <input
                      type="number"
                      min={1}
                      value={seatCount}
                      onChange={(e) => setSeatCount(Number(e.target.value))}
                      required
                      className="w-20 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={createTableMutation.isPending}
                    className="rounded-lg bg-brand-purple px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-purple-dark disabled:opacity-50"
                  >
                    {createTableMutation.isPending ? "Adding…" : "Add table"}
                  </button>
                </form>
              )}
              {createTableMutation.isError && (
                <p className="mt-3 text-sm text-brand-red">
                  {createTableMutation.error instanceof ApiError
                    ? createTableMutation.error.message
                    : "Couldn't add that table."}
                </p>
              )}
            </Card>
          </div>

          <div className="mt-6">
            {(tablesQuery.isLoading || floorsQuery.isLoading) && <p className="text-sm text-slate-500">Loading tables…</p>}
            {(tablesQuery.isError || floorsQuery.isError) && (
              <p className="text-sm text-brand-red">
                {tablesQuery.error instanceof ApiError
                  ? tablesQuery.error.message
                  : floorsQuery.error instanceof ApiError
                    ? floorsQuery.error.message
                    : "Couldn't load tables."}
              </p>
            )}

            {tablesQuery.data && tables.length === 0 && (
              <Card>
                <p className="text-sm text-slate-500">No tables yet — add your first one above.</p>
              </Card>
            )}

            {tablesQuery.data && tables.length > 0 && (
              <Card title="All tables">
                <ul className="-my-5 divide-y divide-slate-100">
                  {tables.map((table) => (
                    <li key={table.id} className="flex items-center justify-between gap-4 py-4 first:pt-0 last:pb-0">
                      <div>
                        <p className="font-medium text-slate-900">Table {table.name}</p>
                        <p className="text-sm text-slate-500">
                          {floorNameById.get(table.floorId) ?? "—"} · {table.seatCount} seats
                        </p>
                      </div>
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_STYLE[table.status]}`}>
                        {table.status.replace(/_/g, " ")}
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>
        </>
      )}
    </AppShell>
  );
}
