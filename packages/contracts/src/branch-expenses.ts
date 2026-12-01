import { z } from "zod";
import { pageResponseSchema } from "./pagination.js";

const MINOR_UNITS_PATTERN = /^-?\d+$/;
const MinorUnitsSchema = z.string().regex(MINOR_UNITS_PATTERN, "must be an integer string");

export const CreateExpenseCategorySchema = z.object({
  name: z.string().min(1),
});
export type CreateExpenseCategory = z.infer<typeof CreateExpenseCategorySchema>;

export const UpdateExpenseCategorySchema = z.object({
  name: z.string().min(1).optional(),
  isActive: z.boolean().optional(),
});
export type UpdateExpenseCategory = z.infer<typeof UpdateExpenseCategorySchema>;

export const ExpenseCategorySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  isActive: z.boolean(),
  createdAt: z.string(),
});
export type ExpenseCategory = z.infer<typeof ExpenseCategorySchema>;

export const BranchExpenseStatusSchema = z.enum(["pending", "approved", "rejected"]);
export type BranchExpenseStatus = z.infer<typeof BranchExpenseStatusSchema>;

export const CreateBranchExpenseSchema = z.object({
  branchId: z.string().uuid(),
  categoryId: z.string().uuid(),
  amountMinor: MinorUnitsSchema,
  currency: z.string().min(1),
  description: z.string().min(1).optional(),
  /** Date only (YYYY-MM-DD) — when the expense actually occurred, not when it was submitted. */
  expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD"),
});
export type CreateBranchExpense = z.infer<typeof CreateBranchExpenseSchema>;

/** Only accepted while the expense is still "pending" — the server, not the caller, enforces this. */
export const UpdateBranchExpenseSchema = z.object({
  categoryId: z.string().uuid().optional(),
  amountMinor: MinorUnitsSchema.optional(),
  description: z.string().min(1).nullable().optional(),
  expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD").optional(),
});
export type UpdateBranchExpense = z.infer<typeof UpdateBranchExpenseSchema>;

export const ApproveBranchExpenseSchema = z.object({
  managerUserId: z.string().uuid(),
  managerPin: z.string().min(1),
});
export type ApproveBranchExpense = z.infer<typeof ApproveBranchExpenseSchema>;

export const RejectBranchExpenseSchema = z.object({
  managerUserId: z.string().uuid(),
  managerPin: z.string().min(1),
  reason: z.string().min(1),
});
export type RejectBranchExpense = z.infer<typeof RejectBranchExpenseSchema>;

export const BranchExpenseSchema = z.object({
  id: z.string().uuid(),
  branchId: z.string().uuid(),
  categoryId: z.string().uuid(),
  amountMinor: MinorUnitsSchema,
  currency: z.string(),
  description: z.string().nullable(),
  expenseDate: z.string(),
  status: BranchExpenseStatusSchema,
  submittedByUserId: z.string().uuid(),
  submittedAt: z.string(),
  approvedByUserId: z.string().uuid().nullable(),
  approvedAt: z.string().nullable(),
  rejectedByUserId: z.string().uuid().nullable(),
  rejectedAt: z.string().nullable(),
  rejectionReason: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type BranchExpense = z.infer<typeof BranchExpenseSchema>;

export const ListBranchExpensesQuerySchema = z.object({
  branchId: z.string().uuid().optional(),
  status: BranchExpenseStatusSchema.optional(),
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type ListBranchExpensesQuery = z.infer<typeof ListBranchExpensesQuerySchema>;

export const BranchExpensePageSchema = pageResponseSchema(BranchExpenseSchema);
export type BranchExpensePage = z.infer<typeof BranchExpensePageSchema>;

export const ExpenseAttachmentSchema = z.object({
  id: z.string().uuid(),
  branchExpenseId: z.string().uuid(),
  fileUrl: z.string(),
  fileName: z.string(),
  contentType: z.string(),
  uploadedByUserId: z.string().uuid(),
  createdAt: z.string(),
});
export type ExpenseAttachment = z.infer<typeof ExpenseAttachmentSchema>;
