import { Body, Controller, Post, UseGuards } from "@nestjs/common";
import { PinLoginRequestSchema } from "@mezbaan/contracts";
import { AuthService, type LoginResult } from "./auth.service.js";
import { CurrentDevice, DeviceAuthGuard } from "./device-auth.guard.js";
import { type DeviceRecord } from "./device.service.js";
import { parseOrBadRequest } from "./validation.js";

/**
 * P4-02: the desktop till's own login route — deliberately not on
 * `AuthController` itself (that controller's module, `AuthModule`, is
 * global and set up exactly once across every app; `DeviceAuthGuard` needs
 * `DeviceService` in scope, which only `DevicesTerminalModule` — api-pos
 * only — already provides). `AuthService` itself is still the same global
 * instance `AuthController` uses; this is a second controller, not a
 * second service.
 */
@Controller("auth")
export class PinLoginController {
  constructor(private readonly authService: AuthService) {}

  @Post("pin-login")
  @UseGuards(DeviceAuthGuard)
  pinLogin(@CurrentDevice() device: DeviceRecord, @Body() body: unknown): Promise<LoginResult> {
    const { userId, pin } = parseOrBadRequest(PinLoginRequestSchema, body);
    return this.authService.pinLogin({ restaurantId: device.restaurantId, branchId: device.branchId, userId, pin });
  }
}
