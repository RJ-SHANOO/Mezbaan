import { useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Branch, ReportExportRun, ReportExportRunPage, ScheduledReportExport } from "@mezbaan/contracts";
import { apiRequest } from "../lib/api-client.js";
import { reportsApiRequest, ReportsApiError } from "../lib/reports-api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { AppShell } from "../components/AppShell.js";
import { Card } from "../components/Card.js";

const inputClass = "rounded-lg border border-slate-300 px-2 py-1.5 text-xs focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple";
const primaryButtonClass = "rounded-lg bg-brand-purple px-3 py-1.5 text-xs font-medium text-white transition hover:bg-brand-purple-dark disabled:opacity-50";
const secondaryButtonClass = "rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-brand-purple hover:text-brand-purple disabled:opacity-50";

function ErrorNote({ error }: { error: unknown }): ReactElement | null {
  if (!error) return null;
  return <p className="mt-2 text-xs text-brand-red">{error instanceof ReportsApiError ? error.message : "Something went wrong."}</p>;
}

const REPORT_TYPE_LABELS: Record<ScheduledReportExport["reportType"], string> = {
  sales_daily_summary: "Daily sales summary",
  sales_tax_report: "Tax report",
  sales_profit_estimate: "Profit estimate",
  sales_owner_dashboard: "Owner dashboard",
};

/**
 * P4-09: recurring CSV/Excel/PDF exports of the four reports that support
 * it, plus their run history — gated by reports.schedule_exports, lives in
 * api-reports like every other report endpoint. "Run now" is synchronous
 * (ReportExportRunnerService.runOne), not queued, so the button's own
 * pending state is the only progress indicator this needs.
 */
export function ScheduledExportsPage(): ReactElement {
  const session = useAuthStore((state) => state.session);
  const token = session?.accessToken ?? null;
  const queryClient = useQueryClient();

  const branchesQuery = useQuery({
    queryKey: ["branches"],
    queryFn: () => apiRequest<Branch[]>("/branches", { token }),
    enabled: token !== null,
  });
  const branches = branchesQuery.data ?? [];

  const schedulesQuery = useQuery({
    queryKey: ["scheduled-report-exports"],
    queryFn: () => reportsApiRequest<ScheduledReportExport[]>("/scheduled-report-exports", token),
    enabled: token !== null,
  });

  const [showAddForm, setShowAddForm] = useState(false);
  const [addForm, setAddForm] = useState<{ reportType: ScheduledReportExport["reportType"]; branchId: string; format: "csv" | "excel" | "pdf"; frequency: "daily" | "weekly" | "monthly" }>({
    reportType: "sales_daily_summary",
    branchId: "",
    format: "csv",
    frequency: "daily",
  });
  const addMutation = useMutation({
    mutationFn: () =>
      reportsApiRequest<ScheduledReportExport>("/scheduled-report-exports", token, {
        method: "POST",
        body: {
          reportType: addForm.reportType,
          branchId: addForm.reportType === "sales_owner_dashboard" ? undefined : addForm.branchId || undefined,
          format: addForm.format,
          frequency: addForm.frequency,
        },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["scheduled-report-exports"] });
      setShowAddForm(false);
    },
  });

  const [expandedId, setExpandedId] = useState<string | null>(null);

  return (
    <AppShell title="Scheduled Exports">
      <Card title="Scheduled report exports">
        <div className="mb-4 flex justify-end">
          <button type="button" onClick={() => setShowAddForm(!showAddForm)} className={secondaryButtonClass}>
            {showAddForm ? "Cancel" : "New schedule"}
          </button>
        </div>

        {showAddForm && (
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              addMutation.mutate();
            }}
            className="mb-4 flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3"
          >
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Report</span>
              <select
                value={addForm.reportType}
                onChange={(e) => setAddForm({ ...addForm, reportType: e.target.value as ScheduledReportExport["reportType"] })}
                className={inputClass}
              >
                {(Object.keys(REPORT_TYPE_LABELS) as ScheduledReportExport["reportType"][]).map((type) => (
                  <option key={type} value={type}>
                    {REPORT_TYPE_LABELS[type]}
                  </option>
                ))}
              </select>
            </label>
            {addForm.reportType !== "sales_owner_dashboard" && (
              <label className="space-y-1">
                <span className="block text-xs font-medium text-slate-700">Branch</span>
                <select value={addForm.branchId} onChange={(e) => setAddForm({ ...addForm, branchId: e.target.value })} required className={inputClass}>
                  <option value="">Select…</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Format</span>
              <select value={addForm.format} onChange={(e) => setAddForm({ ...addForm, format: e.target.value as "csv" | "excel" | "pdf" })} className={inputClass}>
                <option value="csv">CSV</option>
                <option value="excel">Excel</option>
                <option value="pdf">PDF</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-xs font-medium text-slate-700">Frequency</span>
              <select value={addForm.frequency} onChange={(e) => setAddForm({ ...addForm, frequency: e.target.value as "daily" | "weekly" | "monthly" })} className={inputClass}>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </label>
            <button type="submit" disabled={addMutation.isPending} className={primaryButtonClass}>
              {addMutation.isPending ? "Creating…" : "Create"}
            </button>
            <ErrorNote error={addMutation.error} />
          </form>
        )}

        {schedulesQuery.isLoading && <p className="text-sm text-slate-500">Loading…</p>}
        {schedulesQuery.isError && <p className="text-sm text-brand-red">Couldn't load scheduled exports.</p>}
        {schedulesQuery.isSuccess && schedulesQuery.data.length === 0 && <p className="text-sm text-slate-500">No scheduled exports yet.</p>}

        {schedulesQuery.isSuccess && schedulesQuery.data.length > 0 && (
          <ul className="-my-3 divide-y divide-slate-100">
            {schedulesQuery.data.map((schedule) => (
              <li key={schedule.id} className="py-3">
                <ScheduleRow token={token} schedule={schedule} branches={branches} expanded={expandedId === schedule.id} onToggle={() => setExpandedId(expandedId === schedule.id ? null : schedule.id)} />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </AppShell>
  );
}

function ScheduleRow({
  token,
  schedule,
  branches,
  expanded,
  onToggle,
}: {
  token: string | null;
  schedule: ScheduledReportExport;
  branches: Branch[];
  expanded: boolean;
  onToggle: () => void;
}): ReactElement {
  const queryClient = useQueryClient();
  const branchName = (id: string | null): string => (id ? (branches.find((b) => b.id === id)?.name ?? id.slice(0, 8)) : "All branches");

  const toggleActiveMutation = useMutation({
    mutationFn: () => reportsApiRequest<ScheduledReportExport>(`/scheduled-report-exports/${schedule.id}`, token, { method: "PATCH", body: { isActive: !schedule.isActive } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["scheduled-report-exports"] }),
  });

  const runNowMutation = useMutation({
    mutationFn: () => reportsApiRequest<ReportExportRun>(`/scheduled-report-exports/${schedule.id}/run-now`, token, { method: "POST" }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["scheduled-report-exports"] });
      void queryClient.invalidateQueries({ queryKey: ["report-export-runs", schedule.id] });
    },
  });

  return (
    <div>
      <button type="button" onClick={onToggle} className="flex w-full items-center justify-between gap-4 text-left">
        <div>
          <p className="text-sm font-medium text-slate-900">
            {REPORT_TYPE_LABELS[schedule.reportType]} · {schedule.format.toUpperCase()} · {schedule.frequency}
          </p>
          <p className="text-xs text-slate-500">
            {branchName(schedule.branchId)} · Next run {new Date(schedule.nextRunAt).toLocaleString()}
            {schedule.lastRunAt && ` · Last run ${new Date(schedule.lastRunAt).toLocaleString()}`}
          </p>
        </div>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${schedule.isActive ? "bg-brand-green/10 text-brand-green" : "bg-slate-100 text-slate-500"}`}>
          {schedule.isActive ? "Active" : "Paused"}
        </span>
      </button>

      {expanded && (
        <div className="mt-3 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => runNowMutation.mutate()} disabled={runNowMutation.isPending} className={primaryButtonClass}>
              {runNowMutation.isPending ? "Running…" : "Run now"}
            </button>
            <button type="button" onClick={() => toggleActiveMutation.mutate()} disabled={toggleActiveMutation.isPending} className={secondaryButtonClass}>
              {schedule.isActive ? "Pause" : "Resume"}
            </button>
          </div>
          <ErrorNote error={runNowMutation.error ?? toggleActiveMutation.error} />
          <RunHistory token={token} scheduledExportId={schedule.id} />
        </div>
      )}
    </div>
  );
}

function RunHistory({ token, scheduledExportId }: { token: string | null; scheduledExportId: string }): ReactElement {
  const runsQuery = useQuery({
    queryKey: ["report-export-runs", scheduledExportId],
    queryFn: () => reportsApiRequest<ReportExportRunPage>(`/scheduled-report-exports/${scheduledExportId}/runs?limit=10`, token),
    enabled: token !== null,
  });

  return (
    <div>
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Run history</p>
      {runsQuery.isSuccess && runsQuery.data.items.length === 0 && <p className="text-xs text-slate-500">No runs yet.</p>}
      {runsQuery.isSuccess && runsQuery.data.items.length > 0 && (
        <ul className="space-y-1 text-xs text-slate-600">
          {runsQuery.data.items.map((run) => (
            <li key={run.id} className="flex items-center justify-between gap-2">
              <span>
                {new Date(run.periodFrom).toLocaleDateString()} – {new Date(run.periodTo).toLocaleDateString()}
                {run.status === "failed" && run.errorMessage ? ` — ${run.errorMessage}` : ""}
              </span>
              <span className="flex items-center gap-2">
                <span className={run.status === "completed" ? "text-brand-green" : "text-brand-red"}>{run.status}</span>
                {run.fileUrl && (
                  <a href={run.fileUrl} target="_blank" rel="noreferrer" className="text-brand-purple underline">
                    Download
                  </a>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
