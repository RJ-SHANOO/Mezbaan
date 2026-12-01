import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactElement } from "react";
import type { QrOrderSubmission } from "@mezbaan/contracts";
import { approveQrOrderSubmission, listQrOrderSubmissions, rejectQrOrderSubmission } from "../shared/qr-order-submissions-client.js";
import { ApiError } from "../shared/api-client.js";

const PENDING_QUERY_KEY = ["qr-order-submissions", "pending"];

/**
 * P4-02: the cashier's review queue for QR orders — see
 * qr-order-submissions.service.ts's own docs for why this is a
 * whole-submission approve/reject, not per item. Needs a real JWT
 * (`accessToken`), so this screen simply isn't reachable while this
 * terminal's logged in offline (StaffLoginGate's own fallback path) —
 * documented, not silently broken: the button that opens this screen
 * only shows once a session has one.
 */
export function QrOrdersScreen({ accessToken, onClose }: { accessToken: string; onClose: () => void }): ReactElement {
  const queryClient = useQueryClient();
  const [actionError, setActionError] = useState<string | null>(null);
  const [workingId, setWorkingId] = useState<string | null>(null);

  const submissionsQuery = useQuery({
    queryKey: PENDING_QUERY_KEY,
    queryFn: () => listQrOrderSubmissions(accessToken, "pending"),
    refetchInterval: 10_000,
  });

  async function handleApprove(submission: QrOrderSubmission): Promise<void> {
    setActionError(null);
    setWorkingId(submission.id);
    try {
      await approveQrOrderSubmission(accessToken, submission.id);
      await queryClient.invalidateQueries({ queryKey: PENDING_QUERY_KEY });
    } catch (error) {
      setActionError(error instanceof ApiError ? error.message : "Couldn't approve this order. Try again.");
    } finally {
      setWorkingId(null);
    }
  }

  async function handleReject(submission: QrOrderSubmission): Promise<void> {
    setActionError(null);
    setWorkingId(submission.id);
    try {
      await rejectQrOrderSubmission(accessToken, submission.id);
      await queryClient.invalidateQueries({ queryKey: PENDING_QUERY_KEY });
    } catch (error) {
      setActionError(error instanceof ApiError ? error.message : "Couldn't reject this order. Try again.");
    } finally {
      setWorkingId(null);
    }
  }

  const submissions = submissionsQuery.data ?? [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="flex max-h-[80vh] w-full max-w-lg flex-col rounded-xl bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-800">QR Orders Awaiting Approval</h2>
          <button type="button" onClick={onClose} className="text-sm text-slate-500 hover:text-slate-700">
            Close
          </button>
        </div>

        {submissionsQuery.isError && <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">Couldn't load QR orders. Retrying…</p>}
        {actionError && <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{actionError}</p>}

        <div className="flex-1 space-y-3 overflow-y-auto">
          {submissions.length === 0 && !submissionsQuery.isLoading && <p className="text-sm text-slate-400">No QR orders waiting right now.</p>}
          {submissions.map((submission) => (
            <div key={submission.id} className="rounded-lg border border-slate-200 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-900">{submission.tableName}</span>
                <span className="text-xs text-slate-400">{new Date(submission.submittedAt).toLocaleTimeString()}</span>
              </div>
              <ul className="mb-3 space-y-1">
                {submission.items.map((item) => (
                  <li key={item.id} className="text-sm text-slate-700">
                    {item.quantity}× {item.name}
                    {item.notes && <span className="ml-1 text-xs italic text-slate-500">({item.notes})</span>}
                  </li>
                ))}
              </ul>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={workingId === submission.id}
                  onClick={() => handleApprove(submission)}
                  className="flex-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  Approve
                </button>
                <button
                  type="button"
                  disabled={workingId === submission.id}
                  onClick={() => handleReject(submission)}
                  className="flex-1 rounded-lg border border-red-300 px-3 py-2 text-sm font-semibold text-red-600 disabled:opacity-50"
                >
                  Reject
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
