import { z } from "zod";

// P4-10: Pakistan taxes restaurant food/beverage service provincially, not
// federally — see docs/task-log.md#p4-10 for why this list is what it is.
export const TaxAuthoritySchema = z.enum(["PRA", "SRB", "KPRA", "BRA", "FBR_ICT"]);
export type TaxAuthority = z.infer<typeof TaxAuthoritySchema>;

export const TaxAuthorityEnvironmentSchema = z.enum(["sandbox", "production"]);
export type TaxAuthorityEnvironment = z.infer<typeof TaxAuthorityEnvironmentSchema>;

export const SetTaxAuthorityRegistrationSchema = z.object({
  authority: TaxAuthoritySchema,
  posId: z.string().min(1),
  apiToken: z.string().min(1),
  // The authority's own tariff/classification code (PRA's "PCTCode", from its
  // 2nd Schedule) — owner-supplied, never defaulted or guessed (see the
  // schema's own docs for why).
  pctCode: z.string().min(1).optional(),
  environment: TaxAuthorityEnvironmentSchema.optional(),
  isActive: z.boolean().optional(),
});
export type SetTaxAuthorityRegistration = z.infer<typeof SetTaxAuthorityRegistrationSchema>;

// Deliberately omits apiToken — write-only after it's set, same as a manager PIN
// (rule 20: never log or return a credential once stored).
export const TaxAuthorityRegistrationSchema = z.object({
  branchId: z.string().uuid(),
  authority: TaxAuthoritySchema,
  posId: z.string(),
  pctCode: z.string().nullable(),
  environment: TaxAuthorityEnvironmentSchema,
  isActive: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TaxAuthorityRegistration = z.infer<typeof TaxAuthorityRegistrationSchema>;

export const TaxAuthoritySubmissionStatusSchema = z.enum(["acknowledged", "failed"]);
export type TaxAuthoritySubmissionStatus = z.infer<typeof TaxAuthoritySubmissionStatusSchema>;

export const TaxAuthoritySubmissionSchema = z.object({
  id: z.string().uuid(),
  invoiceId: z.string().uuid(),
  authority: TaxAuthoritySchema,
  attemptNumber: z.number().int().positive(),
  status: TaxAuthoritySubmissionStatusSchema,
  authorityInvoiceNumber: z.string().nullable(),
  authorityQrPayload: z.string().nullable(),
  errorMessage: z.string().nullable(),
  createdAt: z.string(),
});
export type TaxAuthoritySubmission = z.infer<typeof TaxAuthoritySubmissionSchema>;
