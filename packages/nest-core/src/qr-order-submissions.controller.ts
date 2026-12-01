import { Body, Controller, Get, Param, Post, Query, UnauthorizedException } from "@nestjs/common";
import { z } from "zod";
import { ListQrOrderSubmissionsQuerySchema, RejectQrOrderSubmissionSchema, type QrOrderSubmission } from "@mezbaan/contracts";
import { RequirePermission } from "./permission.decorator.js";
import { QrOrderSubmissionsService, type QrOrderSubmissionRecord } from "./qr-order-submissions.service.js";
import { getTenantContext } from "./tenant-context.js";
import { parseOrBadRequest } from "./validation.js";

const SubmissionIdParamSchema = z.object({ id: z.string().uuid() });

function toResponse(submission: QrOrderSubmissionRecord): QrOrderSubmission {
  return {
    id: submission.id,
    branchId: submission.branchId,
    orderId: submission.orderId,
    tableName: submission.tableName,
    status: submission.status,
    items: submission.items,
    submittedAt: submission.submittedAt.toISOString(),
    approvedByUserId: submission.approvedByUserId,
    approvedAt: submission.approvedAt?.toISOString() ?? null,
    rejectedByUserId: submission.rejectedByUserId,
    rejectedAt: submission.rejectedAt?.toISOString() ?? null,
    rejectionReason: submission.rejectionReason,
  };
}

/** P4-02: the cashier's review queue — gated by `pos.sell` (the task's own
 * wording names "cashier approval," not a manager-PIN action like a
 * discount or refund). */
@Controller("qr-order-submissions")
export class QrOrderSubmissionsController {
  constructor(private readonly qrOrderSubmissionsService: QrOrderSubmissionsService) {}

  @Get()
  @RequirePermission("pos.sell")
  async list(@Query() query: unknown): Promise<QrOrderSubmission[]> {
    const tenant = requireTenant();
    const request = parseOrBadRequest(ListQrOrderSubmissionsQuerySchema, query);
    const submissions = await this.qrOrderSubmissionsService.list({ restaurantId: tenant.restaurantId, ...request });
    return submissions.map(toResponse);
  }

  @Post(":id/approve")
  @RequirePermission("pos.sell")
  async approve(@Param() params: unknown): Promise<QrOrderSubmission> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(SubmissionIdParamSchema, params);
    const submission = await this.qrOrderSubmissionsService.approve({ restaurantId: tenant.restaurantId, actorUserId: tenant.userId, submissionId: id });
    return toResponse(submission);
  }

  @Post(":id/reject")
  @RequirePermission("pos.sell")
  async reject(@Param() params: unknown, @Body() body: unknown): Promise<QrOrderSubmission> {
    const tenant = requireTenant();
    const { id } = parseOrBadRequest(SubmissionIdParamSchema, params);
    const request = parseOrBadRequest(RejectQrOrderSubmissionSchema, body);
    const submission = await this.qrOrderSubmissionsService.reject({ restaurantId: tenant.restaurantId, actorUserId: tenant.userId, submissionId: id, reason: request.reason });
    return toResponse(submission);
  }
}

function requireTenant(): { restaurantId: string; userId: string } {
  const tenant = getTenantContext();
  if (!tenant.authenticated || !tenant.restaurantId || !tenant.userId) {
    throw new UnauthorizedException("Authentication required");
  }
  return { restaurantId: tenant.restaurantId, userId: tenant.userId };
}
