import { useState, type FormEvent, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Branch, BranchExpense, BranchExpensePage, BranchExpenseStatus, ExpenseCategory, User } from "@mezbaan/contracts";
import { apiRequest, ApiError } from "../lib/api-client.js";
import { useAuthStore } from "../lib/auth-store.js";
import { formatMoney } from "../lib/format-money.js";
import { AppShell } from "../components/AppShell.js";
import { Card } from "../components/Card.js";
import { StatCard } from "../components/StatCard.js";
import { ManagerPinApproval } from "../components/ManagerPinApproval.js";
import { CheckCircleIcon, ClockIcon, PauseCircleIcon } from "../components/icons.js";

const inputClass = "rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-1 focus:ring-brand-purple";
const primaryButtonClass = "rounded-lg bg-brand-purple px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-purple-dark disabled:opacity-50";
const secondaryButtonClass = "rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-brand-purple hover:text-brand-purple disabled:opacity-50";
const DEFAULT_CURRENCY = "PKR";

const STATUS_TONE: Record<BranchExpenseStatus, string> = {
  pending: "bg-brand-amber/10 text-brand-amber",
  approved: "bg-brand-green/10 text-brand-green",
  rejected: "bg-brand-red/10 text-brand-red",
};

function ErrorNote({ error }: { error: unknown }): ReactElement | null {
  if (!error) return null;
  return <p className="mt-3 text-sm text-brand-red">{error instanceof ApiError ? error.message : "Something went wrong."}</p>;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Reject needs a reason alongside the manager PIN — a slightly different
 * shape from ManagerPinApproval's plain {managerUserId, managerPin}, so
 * this is its own small inline form rather than stretching that shared
 * component to cover a field it was never built for. */
function RejectExpenseForm({
  users,
  onReject,
  pending,
  error,
}: {
  users: User[];
  onReject: (managerUserId: string, managerPin: string, reason: string) => void;
  pending: boolean;
  error?: string | null;
}): ReactElement {
  const [managerUserId, setManagerUserId] = useState("");
  const [managerPin, setManagerPin] = useState("");
  const [reason, setReason] = useState("");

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
      <label className="space-y-1">
        <span className="block text-xs font-medium text-slate-700">Reason</span>
        <input value={reason} onChange={(e) => setReason(e.target.value)} className={`${inputClass} w-48`} />
      </label>
      <button
        type="button"
        disabled={pending || managerUserId === "" || managerPin === "" || reason === ""}
        onClick={() => onReject(managerUserId, managerPin, reason)}
        className="rounded-lg bg-brand-red px-4 py-2 text-sm font-medium text-white transition hover:brightness-95 disabled:opacity-50"
      >
        {pending ? "Rejecting…" : "Reject"}
      </button>
      {error && <p className="w-full text-xs text-brand-red">{error}</p>}
    </div>
  );
}

function ExpenseRow({ expense, categories, users, token }: { expense: BranchExpense; categories: ExpenseCategory[]; users: User[]; token: string | null }): ReactElement {
  const queryClient = useQueryClient();
  const [action, setAction] = useState<"approve" | "reject" | null>(null);
  const categoryName = categories.find((c) => c.id === expense.categoryId)?.name ?? expense.categoryId.slice(0, 8);

  const approveMutation = useMutation({
    mutationFn: (fields: { managerUserId: string; managerPin: string }) =>
      apiRequest<BranchExpense>(`/branch-expenses/${expense.id}/approve`, { method: "POST", body: fields, token }),
    onSuccess: () => {
      setAction(null);
      void queryClient.invalidateQueries({ queryKey: ["branch-expenses"] });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: (fields: { managerUserId: string; managerPin: string; reason: string }) =>
      apiRequest<BranchExpense>(`/branch-expenses/${expense.id}/reject`, { method: "POST", body: fields, token }),
    onSuccess: () => {
      setAction(null);
      void queryClient.invalidateQueries({ queryKey: ["branch-expenses"] });
    },
  });

  return (
    <li className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="font-medium text-slate-900">{formatMoney(expense.amountMinor, expense.currency)}</p>
          <p className="text-sm text-slate-500">
            {categoryName} · {expense.expenseDate}
            {expense.description ? ` · ${expense.description}` : ""}
          </p>
          {expense.status === "rejected" && expense.rejectionReason && <p className="text-xs text-brand-red">Reason: {expense.rejectionReason}</p>}
        </div>
        <div className="flex items-center gap-2">
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_TONE[expense.status]}`}>{expense.status}</span>
          {expense.status === "pending" && (
            <>
              <button type="button" onClick={() => setAction(action === "approve" ? null : "approve")} className={secondaryButtonClass}>
                Approve
              </button>
              <button type="button" onClick={() => setAction(action === "reject" ? null : "reject")} className={secondaryButtonClass}>
                Reject
              </button>
            </>
          )}
        </div>
      </div>

      {action === "approve" && (
        <ManagerPinApproval
          users={users}
          pending={approveMutation.isPending}
          error={approveMutation.error instanceof ApiError ? approveMutation.error.message : null}
          onApprove={(managerUserId, managerPin) => approveMutation.mutate({ managerUserId, managerPin })}
        />
      )}
      {action === "reject" && (
        <RejectExpenseForm
          users={users}
          pending={rejectMutation.isPending}
          error={rejectMutation.error instanceof ApiError ? rejectMutation.error.message : null}
          onReject={(managerUserId, managerPin, reason) => rejectMutation.mutate({ managerUserId, managerPin, reason })}
        />
      )}
    </li>
  );
}

export function ExpensesPage(): ReactElement {
  const session = useAuthStore((state) => state.session);
  const token = session?.accessToken ?? null;
  const queryClient = useQueryClient();

  const branchesQuery = useQuery({
    queryKey: ["branches"],
    queryFn: () => apiRequest<Branch[]>("/branches", { token }),
    enabled: token !== null,
  });
  const branches = branchesQuery.data ?? [];
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);
  const activeBranchId = selectedBranchId ?? branches[0]?.id ?? null;

  const [statusFilter, setStatusFilter] = useState<BranchExpenseStatus | "all">("all");

  const categoriesQuery = useQuery({
    queryKey: ["expense-categories"],
    queryFn: () => apiRequest<ExpenseCategory[]>("/expense-categories", { token }),
    enabled: token !== null,
  });
  const categories = categoriesQuery.data ?? [];
  const activeCategories = categories.filter((c) => c.isActive);

  const usersQuery = useQuery({
    queryKey: ["users"],
    queryFn: () => apiRequest<User[]>("/users", { token }),
    enabled: token !== null,
  });

  const expensesQuery = useQuery({
    queryKey: ["branch-expenses", activeBranchId, statusFilter],
    queryFn: () =>
      apiRequest<BranchExpensePage>(
        `/branch-expenses?branchId=${activeBranchId}${statusFilter !== "all" ? `&status=${statusFilter}` : ""}`,
        { token },
      ),
    enabled: token !== null && activeBranchId !== null,
  });
  const expenses = expensesQuery.data?.items ?? [];

  const createCategoryMutation = useMutation({
    mutationFn: (body: { name: string }) => apiRequest<ExpenseCategory>("/expense-categories", { method: "POST", body, token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["expense-categories"] }),
  });

  const toggleCategoryMutation = useMutation({
    mutationFn: (category: ExpenseCategory) =>
      apiRequest<ExpenseCategory>(`/expense-categories/${category.id}`, { method: "PATCH", body: { isActive: !category.isActive }, token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["expense-categories"] }),
  });

  const createExpenseMutation = useMutation({
    mutationFn: (body: { branchId: string; categoryId: string; amountMinor: string; currency: string; description?: string; expenseDate: string }) =>
      apiRequest<BranchExpense>("/branch-expenses", { method: "POST", body, token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["branch-expenses"] }),
  });

  const [categoryName, setCategoryName] = useState("");
  const [expenseCategoryId, setExpenseCategoryId] = useState("");
  const [amountMinor, setAmountMinor] = useState("");
  const [description, setDescription] = useState("");
  const [expenseDate, setExpenseDate] = useState(todayIso());

  function handleCreateCategory(event: FormEvent): void {
    event.preventDefault();
    createCategoryMutation.mutate({ name: categoryName }, { onSuccess: () => setCategoryName("") });
  }

  function handleCreateExpense(event: FormEvent): void {
    event.preventDefault();
    if (activeBranchId === null || expenseCategoryId === "") return;
    createExpenseMutation.mutate(
      { branchId: activeBranchId, categoryId: expenseCategoryId, amountMinor, currency: DEFAULT_CURRENCY, description: description || undefined, expenseDate },
      {
        onSuccess: () => {
          setAmountMinor("");
          setDescription("");
        },
      },
    );
  }

  const pendingCount = expenses.filter((e) => e.status === "pending").length;
  const approvedCount = expenses.filter((e) => e.status === "approved").length;
  const rejectedCount = expenses.filter((e) => e.status === "rejected").length;

  return (
    <AppShell title="Expenses">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        {branches.length > 1 && (
          <select
            value={activeBranchId ?? ""}
            onChange={(e) => setSelectedBranchId(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-brand-purple focus:outline-none"
          >
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}
        <div className="flex rounded-lg border border-slate-200 bg-white p-1">
          {(["all", "pending", "approved", "rejected"] as const).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setStatusFilter(status)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize transition ${
                statusFilter === status ? "bg-brand-purple text-white" : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              {status}
            </button>
          ))}
        </div>
      </div>

      {branchesQuery.isSuccess && branches.length === 0 && (
        <Card>
          <p className="text-sm text-slate-500">No branches yet — add one on the Branches page first.</p>
        </Card>
      )}

      {activeBranchId && (
        <>
          {expensesQuery.data && (
            <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <StatCard label="Pending" value={pendingCount} icon={<ClockIcon className="h-5 w-5" />} tone="amber" />
              <StatCard label="Approved" value={approvedCount} icon={<CheckCircleIcon className="h-5 w-5" />} tone="green" />
              <StatCard label="Rejected" value={rejectedCount} icon={<PauseCircleIcon className="h-5 w-5" />} tone="red" />
            </div>
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card title="Expense categories">
              <form onSubmit={handleCreateCategory} className="mb-4 flex flex-wrap items-end gap-3">
                <label className="space-y-1">
                  <span className="block text-sm font-medium text-slate-700">Category name</span>
                  <input value={categoryName} onChange={(e) => setCategoryName(e.target.value)} required className={inputClass} />
                </label>
                <button type="submit" disabled={createCategoryMutation.isPending} className={primaryButtonClass}>
                  {createCategoryMutation.isPending ? "Adding…" : "Add category"}
                </button>
              </form>
              <ErrorNote error={createCategoryMutation.error} />

              {categoriesQuery.isLoading && <p className="text-sm text-slate-500">Loading categories…</p>}
              {categories.length === 0 && categoriesQuery.isSuccess && <p className="text-sm text-slate-500">No categories yet.</p>}
              {categories.length > 0 && (
                <ul className="-my-3 divide-y divide-slate-100">
                  {categories.map((category) => (
                    <li key={category.id} className="flex items-center justify-between py-3 first:pt-0 last:pb-0">
                      <span className="text-sm text-slate-900">{category.name}</span>
                      <div className="flex items-center gap-2">
                        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${category.isActive ? "bg-brand-green/10 text-brand-green" : "bg-slate-100 text-slate-500"}`}>
                          {category.isActive ? "active" : "inactive"}
                        </span>
                        <button type="button" onClick={() => toggleCategoryMutation.mutate(category)} className={secondaryButtonClass}>
                          {category.isActive ? "Deactivate" : "Activate"}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card title="Record an expense">
              {activeCategories.length === 0 ? (
                <p className="text-sm text-slate-500">Add an active category first before recording an expense.</p>
              ) : (
                <form onSubmit={handleCreateExpense} className="flex flex-wrap items-end gap-3">
                  <label className="space-y-1">
                    <span className="block text-sm font-medium text-slate-700">Category</span>
                    <select value={expenseCategoryId} onChange={(e) => setExpenseCategoryId(e.target.value)} required className={inputClass}>
                      <option value="">Select…</option>
                      {activeCategories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="block text-sm font-medium text-slate-700">Amount (minor units)</span>
                    <input value={amountMinor} onChange={(e) => setAmountMinor(e.target.value)} type="number" required className={`${inputClass} w-32`} />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-sm font-medium text-slate-700">Date</span>
                    <input value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} type="date" required className={inputClass} />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-sm font-medium text-slate-700">Description</span>
                    <input value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
                  </label>
                  <button type="submit" disabled={createExpenseMutation.isPending} className={primaryButtonClass}>
                    {createExpenseMutation.isPending ? "Recording…" : "Record expense"}
                  </button>
                </form>
              )}
              <ErrorNote error={createExpenseMutation.error} />
            </Card>
          </div>

          <div className="mt-6">
            <Card title="Expenses">
              {expensesQuery.isLoading && <p className="text-sm text-slate-500">Loading expenses…</p>}
              {expensesQuery.isError && <ErrorNote error={expensesQuery.error} />}
              {expensesQuery.isSuccess && expenses.length === 0 && <p className="text-sm text-slate-500">No expenses in this view yet.</p>}
              {expenses.length > 0 && (
                <ul className="-my-4 divide-y divide-slate-100">
                  {expenses.map((expense) => (
                    <ExpenseRow key={expense.id} expense={expense} categories={categories} users={usersQuery.data ?? []} token={token} />
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </AppShell>
  );
}
