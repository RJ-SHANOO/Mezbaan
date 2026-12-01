import { BadRequestException, Controller, Delete, Get, Param, Post, Req, UnauthorizedException } from "@nestjs/common";
import { z } from "zod";
import type { FastifyRequest } from "fastify";
// Side-effect only, same reasoning as ImageUploadController's own import.
import type {} from "@fastify/multipart";
import type { ExpenseAttachment } from "@mezbaan/contracts";
import { getTenantContext } from "./tenant-context.js";
import { RequirePermission } from "./permission.decorator.js";
import { ExpenseAttachmentsService, type ExpenseAttachmentRecord } from "./expense-attachments.service.js";
import { parseOrBadRequest } from "./validation.js";

const ExpenseIdParamSchema = z.object({ expenseId: z.string().uuid() });
const AttachmentIdParamSchema = z.object({ expenseId: z.string().uuid(), attachmentId: z.string().uuid() });

function toResponse(row: ExpenseAttachmentRecord): ExpenseAttachment {
  return {
    id: row.id,
    branchExpenseId: row.branchExpenseId,
    fileUrl: row.fileUrl,
    fileName: row.fileName,
    contentType: row.contentType,
    uploadedByUserId: row.uploadedByUserId,
    createdAt: row.createdAt.toISOString(),
  };
}

/** P4-06: receipt/invoice files attached to a branch expense — same expenses.manage gating as the expense record itself, since an attachment is part of the same claim, not a separately-approved thing. */
@Controller("branch-expenses/:expenseId/attachments")
export class ExpenseAttachmentsController {
  constructor(private readonly expenseAttachmentsService: ExpenseAttachmentsService) {}

  @Get()
  @RequirePermission("expenses.manage")
  async list(@Param() params: unknown): Promise<ExpenseAttachment[]> {
    const tenant = requireTenant();
    const { expenseId } = parseOrBadRequest(ExpenseIdParamSchema, params);
    const attachments = await this.expenseAttachmentsService.list(tenant.restaurantId, expenseId);
    return attachments.map(toResponse);
  }

  @Post()
  @RequirePermission("expenses.manage")
  async upload(@Param() params: unknown, @Req() request: FastifyRequest): Promise<ExpenseAttachment> {
    const tenant = requireTenant();
    const { expenseId } = parseOrBadRequest(ExpenseIdParamSchema, params);
    const file = await request.file();
    if (!file) throw new BadRequestException("no file uploaded — send multipart/form-data with a 'file' field");
    const buffer = await file.toBuffer();
    const attachment = await this.expenseAttachmentsService.upload({
      restaurantId: tenant.restaurantId,
      actorUserId: tenant.userId,
      branchExpenseId: expenseId,
      buffer,
      contentType: file.mimetype,
      fileName: file.filename,
    });
    return toResponse(attachment);
  }

  @Delete(":attachmentId")
  @RequirePermission("expenses.manage")
  async delete(@Param() params: unknown): Promise<{ deleted: true }> {
    const tenant = requireTenant();
    const { expenseId, attachmentId } = parseOrBadRequest(AttachmentIdParamSchema, params);
    await this.expenseAttachmentsService.delete({ restaurantId: tenant.restaurantId, actorUserId: tenant.userId, branchExpenseId: expenseId, attachmentId });
    return { deleted: true };
  }
}

function requireTenant(): { restaurantId: string; userId: string } {
  const tenant = getTenantContext();
  if (!tenant.authenticated || !tenant.restaurantId || !tenant.userId) {
    throw new UnauthorizedException("Authentication required");
  }
  return { restaurantId: tenant.restaurantId, userId: tenant.userId };
}
