import { Body, Controller, Get, Param, Post } from "@nestjs/common";
import { z } from "zod";
import { PlaceQrOrderSchema, type PublicMenu, type QrOrderConfirmation, type QrTable } from "@mezbaan/contracts";
import { parseOrBadRequest } from "./validation.js";
import { QrOrderingService } from "./qr-ordering.service.js";

const QrTokenParamSchema = z.object({ qrToken: z.string().min(1) });

/**
 * P4-01: the only controller in this codebase with no `@RequirePermission`
 * on any route, deliberately — a customer reaches this with no login at
 * all. `TenantContextGuard`/`PermissionGuard` already pass an anonymous
 * request through untouched (see their own docs); every route here
 * resolves its own tenant from the scanned `qrToken` instead, through
 * `QrOrderingService`.
 */
@Controller("qr")
export class QrOrderingController {
  constructor(private readonly qrOrderingService: QrOrderingService) {}

  @Get(":qrToken")
  async resolve(@Param() params: unknown): Promise<QrTable> {
    const { qrToken } = parseOrBadRequest(QrTokenParamSchema, params);
    return this.qrOrderingService.resolveQrToken(qrToken);
  }

  @Get(":qrToken/menu")
  async menu(@Param() params: unknown): Promise<PublicMenu> {
    const { qrToken } = parseOrBadRequest(QrTokenParamSchema, params);
    return this.qrOrderingService.getPublicMenu(qrToken);
  }

  @Post("orders")
  async placeOrder(@Body() body: unknown): Promise<QrOrderConfirmation> {
    const request = parseOrBadRequest(PlaceQrOrderSchema, body);
    return this.qrOrderingService.placeOrder(request);
  }
}
