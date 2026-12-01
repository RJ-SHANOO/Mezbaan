import { z } from "zod";

export const QrOrderSubmissionStatusSchema = z.enum(["pending", "approved", "rejected"]);
export type QrOrderSubmissionStatus = z.infer<typeof QrOrderSubmissionStatusSchema>;

export const ListQrOrderSubmissionsQuerySchema = z.object({
  branchId: z.string().uuid().optional(),
  status: QrOrderSubmissionStatusSchema.optional(),
});
export type ListQrOrderSubmissionsQuery = z.infer<typeof ListQrOrderSubmissionsQuerySchema>;

export const QrOrderSubmissionItemSchema = z.object({
  id: z.string().uuid(),
  productId: z.string().uuid().nullable(),
  variantId: z.string().uuid().nullable(),
  name: z.string(),
  quantity: z.number().int(),
  notes: z.string().nullable(),
});
export type QrOrderSubmissionItem = z.infer<typeof QrOrderSubmissionItemSchema>;

export const QrOrderSubmissionSchema = z.object({
  id: z.string().uuid(),
  branchId: z.string().uuid(),
  orderId: z.string().uuid(),
  tableName: z.string(),
  status: QrOrderSubmissionStatusSchema,
  items: z.array(QrOrderSubmissionItemSchema),
  submittedAt: z.string(),
  approvedByUserId: z.string().uuid().nullable(),
  approvedAt: z.string().nullable(),
  rejectedByUserId: z.string().uuid().nullable(),
  rejectedAt: z.string().nullable(),
  rejectionReason: z.string().nullable(),
});
export type QrOrderSubmission = z.infer<typeof QrOrderSubmissionSchema>;

export const RejectQrOrderSubmissionSchema = z.object({
  reason: z.string().min(1).optional(),
});
export type RejectQrOrderSubmission = z.infer<typeof RejectQrOrderSubmissionSchema>;
