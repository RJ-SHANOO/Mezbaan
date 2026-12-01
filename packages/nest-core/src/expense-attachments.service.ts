import { randomUUID } from "node:crypto";
import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { and, eq } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { AuditLogService } from "./audit-log.service.js";
import { DATABASE } from "./db.module.js";
import { S3_CLIENT, STORAGE_OPTIONS, type StorageModuleOptions } from "./storage.module.js";

export interface ExpenseAttachmentRecord {
  id: string;
  branchExpenseId: string;
  fileUrl: string;
  fileName: string;
  contentType: string;
  uploadedByUserId: string;
  createdAt: Date;
}

export interface UploadExpenseAttachmentParams {
  restaurantId: string;
  actorUserId: string;
  branchExpenseId: string;
  buffer: Buffer;
  contentType: string;
  fileName: string;
}

export interface DeleteExpenseAttachmentParams {
  restaurantId: string;
  actorUserId: string;
  branchExpenseId: string;
  attachmentId: string;
}

const ALLOWED_CONTENT_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
// Same cap as ImageUploadService — a receipt photo is never going to legitimately exceed this.
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const INVALID_CONTENT_TYPE = `file must be one of: ${[...ALLOWED_CONTENT_TYPES].join(", ")}`;
const FILE_TOO_LARGE = `file must be ${MAX_ATTACHMENT_BYTES / (1024 * 1024)}MB or smaller`;
const EXPENSE_NOT_FOUND = "Branch expense not found";
const ATTACHMENT_NOT_FOUND = "Attachment not found";

/**
 * P4-06: a receipt/invoice attached to a branch expense. Deliberately
 * stores the file as-is — never resized or re-encoded the way
 * ImageUploadService converts a product photo to WebP, since a receipt is
 * evidence of what was actually spent and altering its bytes would defeat
 * the point. Shares StorageModule's S3 client directly rather than
 * depending on ImageUploadService, since its image-only pipeline
 * (PDF rejected, dimensions resized) is the wrong tool here.
 */
@Injectable()
export class ExpenseAttachmentsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(S3_CLIENT) private readonly s3: S3Client,
    @Inject(STORAGE_OPTIONS) private readonly options: StorageModuleOptions,
    private readonly auditLogService: AuditLogService,
  ) {}

  async upload(params: UploadExpenseAttachmentParams): Promise<ExpenseAttachmentRecord> {
    if (!ALLOWED_CONTENT_TYPES.has(params.contentType)) throw new BadRequestException(INVALID_CONTENT_TYPE);
    if (params.buffer.byteLength > MAX_ATTACHMENT_BYTES) throw new BadRequestException(FILE_TOO_LARGE);

    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const expenseRows = await tx
        .select({ id: schema.branchExpenses.id })
        .from(schema.branchExpenses)
        .where(and(eq(schema.branchExpenses.id, params.branchExpenseId), eq(schema.branchExpenses.restaurantId, params.restaurantId)));
      if (!expenseRows[0]) throw new NotFoundException(EXPENSE_NOT_FOUND);

      const key = `expense-attachments/${params.restaurantId}/${params.branchExpenseId}/${randomUUID()}-${params.fileName}`;
      await this.s3.send(new PutObjectCommand({ Bucket: this.options.bucket, Key: key, Body: params.buffer, ContentType: params.contentType }));
      const fileUrl = `${this.options.publicBaseUrl.replace(/\/$/, "")}/${key}`;

      const rows = await tx
        .insert(schema.expenseAttachments)
        .values({ restaurantId: params.restaurantId, branchExpenseId: params.branchExpenseId, fileUrl, fileName: params.fileName, contentType: params.contentType, uploadedByUserId: params.actorUserId })
        .returning();
      const attachment = rows[0];
      if (!attachment) throw new Error("upload: expense attachment insert returned no row");

      await this.auditLogService.record(
        { restaurantId: params.restaurantId, actorUserId: params.actorUserId, action: "branch_expense.attachment_uploaded", targetType: "expense_attachment", targetId: attachment.id, metadata: { branchExpenseId: params.branchExpenseId } },
        tx,
      );
      return attachment;
    });
  }

  async list(restaurantId: string, branchExpenseId: string): Promise<ExpenseAttachmentRecord[]> {
    return withTenant(this.db, { restaurantId }, (tx) => tx.select().from(schema.expenseAttachments).where(and(eq(schema.expenseAttachments.restaurantId, restaurantId), eq(schema.expenseAttachments.branchExpenseId, branchExpenseId))));
  }

  /** Removes the DB reference only — the underlying S3 object is left in place, same documented-gap tradeoff ImageUploadService's own cleanup story already accepts in this codebase, rather than adding delete-object plumbing nothing else here needs yet. */
  async delete(params: DeleteExpenseAttachmentParams): Promise<void> {
    await withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const rows = await tx
        .delete(schema.expenseAttachments)
        .where(and(eq(schema.expenseAttachments.id, params.attachmentId), eq(schema.expenseAttachments.restaurantId, params.restaurantId), eq(schema.expenseAttachments.branchExpenseId, params.branchExpenseId)))
        .returning();
      if (!rows[0]) throw new NotFoundException(ATTACHMENT_NOT_FOUND);

      await this.auditLogService.record(
        { restaurantId: params.restaurantId, actorUserId: params.actorUserId, action: "branch_expense.attachment_deleted", targetType: "expense_attachment", targetId: params.attachmentId, metadata: { branchExpenseId: params.branchExpenseId } },
        tx,
      );
    });
  }
}
