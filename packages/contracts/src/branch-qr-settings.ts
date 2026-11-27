import { z } from "zod";

export const SetQrOrderActorSchema = z.object({
  qrOrderActorUserId: z.string().uuid(),
});
export type SetQrOrderActor = z.infer<typeof SetQrOrderActorSchema>;

export const BranchQrSettingsSchema = z.object({
  id: z.string().uuid(),
  branchId: z.string().uuid(),
  qrOrderActorUserId: z.string().uuid().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type BranchQrSettings = z.infer<typeof BranchQrSettingsSchema>;
