import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { and, eq, isNull } from "drizzle-orm";
import { schema, withTenant, type Database } from "@mezbaan/db";
import { AuditLogService } from "./audit-log.service.js";
import { DATABASE } from "./db.module.js";
import { generateOpaqueToken, hashOpaqueToken, parseOpaqueTokenRestaurantId } from "./opaque-token.js";
import { hashPassword, verifyPassword } from "./password.js";
import { signAccessToken } from "./tenant-context.js";

export const AUTH_OPTIONS = Symbol("AUTH_OPTIONS");

export interface AuthServiceOptions {
  jwtSecret: string;
  accessTokenTtlSeconds?: number;
  refreshTokenTtlDays?: number;
  passwordResetTtlMinutes?: number;
}

export interface LoginResult {
  accessToken: string;
  refreshToken: string;
}

const INVALID_CREDENTIALS = "Invalid email or password";
const INVALID_REFRESH_TOKEN = "Invalid or expired refresh token";
const INVALID_RESET_TOKEN = "Invalid or expired reset token";
const INVALID_PIN = "Invalid PIN";
const PIN_LOCKED = "This PIN is temporarily locked after too many failed attempts";
const PIN_MAX_FAILED_ATTEMPTS = 5;
const PIN_LOCKOUT_MINUTES = 15;

@Injectable()
export class AuthService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly auditLogService: AuditLogService,
    @Inject(AUTH_OPTIONS) private readonly options: AuthServiceOptions,
  ) {}

  private get refreshTokenTtlMs(): number {
    return (this.options.refreshTokenTtlDays ?? 30) * 24 * 60 * 60 * 1000;
  }

  private get passwordResetTtlMs(): number {
    return (this.options.passwordResetTtlMinutes ?? 60) * 60 * 1000;
  }

  /** Resolving "which restaurant is this login for" happens before we know the tenant
   * context — the same bootstrap problem restaurant creation has (see restaurants.ts).
   * Uses a privileged lookup internally; the caller never supplies a restaurantId. */
  private async resolveRestaurantId(slug: string): Promise<string> {
    const rows = await withTenant(this.db, { restaurantId: null, isSuperAdmin: true }, (tx) =>
      tx
        .select({ id: schema.restaurants.id, status: schema.restaurants.status })
        .from(schema.restaurants)
        .where(eq(schema.restaurants.slug, slug)),
    );
    const restaurant = rows[0];
    if (!restaurant || restaurant.status !== "active") {
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }
    return restaurant.id;
  }

  async login(params: { restaurantSlug: string; email: string; password: string }): Promise<LoginResult> {
    const restaurantId = await this.resolveRestaurantId(params.restaurantSlug);

    return withTenant(this.db, { restaurantId }, async (tx) => {
      const rows = await tx
        .select({
          id: schema.users.id,
          passwordHash: schema.users.passwordHash,
          status: schema.users.status,
          branchId: schema.users.branchId,
          roleKey: schema.roles.key,
        })
        .from(schema.users)
        .innerJoin(schema.roles, eq(schema.users.roleId, schema.roles.id))
        .where(and(eq(schema.users.restaurantId, restaurantId), eq(schema.users.email, params.email)));

      const user = rows[0];
      // Same generic error whether the email doesn't exist or the password is wrong —
      // never reveal which, that's how account enumeration happens.
      if (!user || user.status !== "active" || !(await verifyPassword(params.password, user.passwordHash))) {
        throw new UnauthorizedException(INVALID_CREDENTIALS);
      }

      return this.issueSession(tx, {
        restaurantId,
        userId: user.id,
        roleKey: user.roleKey,
        branchId: user.branchId,
      });
    });
  }

  /**
   * P4-02: the desktop till's own staff login — a cashier picks their own
   * name (already synced to the terminal, P1-27) and enters their PIN,
   * rather than typing an email and password on a touchscreen. The device
   * itself is already authenticated (DeviceAuthGuard, via the caller's own
   * device token) — this only has to confirm which staff member is
   * actually standing at it right now, then issue the same kind of session
   * `login` does, so a logged-in till can call any JWT-gated endpoint.
   *
   * Reuses `manager_pins` (same table ManagerPinService.approve reads) —
   * every staff member who's set a PIN has one row there regardless of
   * role, "manager" in the name notwithstanding. A separate hash-check +
   * lockout here, rather than calling into ManagerPinService, since that
   * service's one method is shaped around *approving someone else's*
   * pending action (and the specific permission that requires); logging
   * into your own session needs neither.
   */
  async pinLogin(params: { restaurantId: string; branchId: string | null; userId: string; pin: string }): Promise<LoginResult> {
    return withTenant(this.db, { restaurantId: params.restaurantId }, async (tx) => {
      const rows = await tx
        .select({
          roleKey: schema.roles.key,
          userStatus: schema.users.status,
          userBranchId: schema.users.branchId,
          pinId: schema.managerPins.id,
          pinHash: schema.managerPins.pinHash,
          failedAttempts: schema.managerPins.failedAttempts,
          lockedUntil: schema.managerPins.lockedUntil,
        })
        .from(schema.users)
        .innerJoin(schema.roles, eq(schema.users.roleId, schema.roles.id))
        .leftJoin(schema.managerPins, eq(schema.managerPins.userId, schema.users.id))
        .where(and(eq(schema.users.id, params.userId), eq(schema.users.restaurantId, params.restaurantId)));

      const row = rows[0];
      if (!row || row.userStatus !== "active" || !row.pinId || !row.pinHash) {
        throw new UnauthorizedException(INVALID_PIN);
      }
      if (row.lockedUntil && row.lockedUntil.getTime() > Date.now()) {
        throw new UnauthorizedException(PIN_LOCKED);
      }

      if (!(await verifyPassword(params.pin, row.pinHash))) {
        const failedAttempts = (row.failedAttempts ?? 0) + 1;
        const locked = failedAttempts >= PIN_MAX_FAILED_ATTEMPTS;
        await tx
          .update(schema.managerPins)
          .set({ failedAttempts: locked ? 0 : failedAttempts, lockedUntil: locked ? new Date(Date.now() + PIN_LOCKOUT_MINUTES * 60 * 1000) : null, updatedAt: new Date() })
          .where(eq(schema.managerPins.id, row.pinId));
        await this.auditLogService.record(
          { restaurantId: params.restaurantId, branchId: params.branchId, actorUserId: params.userId, action: locked ? "auth.pin_login_locked" : "auth.pin_login_denied", targetType: "user", targetId: params.userId },
          tx,
        );
        throw new UnauthorizedException(locked ? PIN_LOCKED : INVALID_PIN);
      }

      await tx.update(schema.managerPins).set({ failedAttempts: 0, lockedUntil: null, updatedAt: new Date() }).where(eq(schema.managerPins.id, row.pinId));
      await this.auditLogService.record(
        { restaurantId: params.restaurantId, branchId: params.branchId, actorUserId: params.userId, action: "auth.pin_login_succeeded", targetType: "user", targetId: params.userId },
        tx,
      );

      return this.issueSession(tx, { restaurantId: params.restaurantId, userId: params.userId, roleKey: row.roleKey, branchId: row.userBranchId });
    });
  }

  /**
   * A user whose seeded role (packages/db/src/seed.ts) is "super_admin" gets a
   * platform-wide token here instead of a tenant-scoped one — `restaurantId: null`,
   * same shape every super-admin-only controller (RestaurantsAdminController,
   * PlatformRevenueController, …) already expects via getTenantContext(). The user
   * row itself still has to live under *some* restaurant (users.restaurantId is
   * NOT NULL, an RLS tenant table) — that's bookkeeping only, not a tenant they can
   * act as; TenantContextGuard requires a real restaurantId for any route that
   * isn't super-admin-only, so this token can't reach ordinary tenant endpoints.
   */
  private async issueSession(
    tx: Database,
    params: { restaurantId: string; userId: string; roleKey: string; branchId: string | null },
  ): Promise<LoginResult> {
    const isSuperAdmin = params.roleKey === "super_admin";
    const accessToken = signAccessToken(
      {
        sub: params.userId,
        restaurantId: isSuperAdmin ? null : params.restaurantId,
        isSuperAdmin,
        roleKey: params.roleKey,
        branchId: isSuperAdmin ? null : params.branchId,
      },
      { secret: this.options.jwtSecret, expiresInSeconds: this.options.accessTokenTtlSeconds },
    );

    const refreshToken = generateOpaqueToken(params.restaurantId);
    await tx.insert(schema.sessions).values({
      restaurantId: params.restaurantId,
      userId: params.userId,
      refreshTokenHash: hashOpaqueToken(refreshToken),
      expiresAt: new Date(Date.now() + this.refreshTokenTtlMs),
    });

    return { accessToken, refreshToken };
  }

  async refresh(refreshToken: string): Promise<LoginResult> {
    const restaurantId = parseOpaqueTokenRestaurantId(refreshToken);
    if (!restaurantId) {
      throw new UnauthorizedException(INVALID_REFRESH_TOKEN);
    }
    const tokenHash = hashOpaqueToken(refreshToken);

    return withTenant(this.db, { restaurantId }, async (tx) => {
      const rows = await tx
        .select({
          sessionId: schema.sessions.id,
          userId: schema.sessions.userId,
          expiresAt: schema.sessions.expiresAt,
          revokedAt: schema.sessions.revokedAt,
          roleKey: schema.roles.key,
          branchId: schema.users.branchId,
          userStatus: schema.users.status,
        })
        .from(schema.sessions)
        .innerJoin(schema.users, eq(schema.sessions.userId, schema.users.id))
        .innerJoin(schema.roles, eq(schema.users.roleId, schema.roles.id))
        .where(and(eq(schema.sessions.restaurantId, restaurantId), eq(schema.sessions.refreshTokenHash, tokenHash)));

      const session = rows[0];
      if (
        !session ||
        session.revokedAt !== null ||
        session.expiresAt.getTime() < Date.now() ||
        session.userStatus !== "active"
      ) {
        throw new UnauthorizedException(INVALID_REFRESH_TOKEN);
      }

      // Rotate on every use: revoke this session, issue a fresh one. A stolen refresh
      // token that's already been used by its legitimate owner can't be replayed.
      await tx
        .update(schema.sessions)
        .set({ revokedAt: new Date(), lastUsedAt: new Date() })
        .where(eq(schema.sessions.id, session.sessionId));

      return this.issueSession(tx, {
        restaurantId,
        userId: session.userId,
        roleKey: session.roleKey,
        branchId: session.branchId,
      });
    });
  }

  /** Idempotent and silent on an already-meaningless token — logout should never be a
   * user-facing error just because the client's token was already stale. Only audits
   * when a session was actually revoked — a no-op logout isn't a security event. */
  async logout(refreshToken: string): Promise<void> {
    const restaurantId = parseOpaqueTokenRestaurantId(refreshToken);
    if (!restaurantId) return;
    const tokenHash = hashOpaqueToken(refreshToken);

    await withTenant(this.db, { restaurantId }, async (tx) => {
      const revokedRows = await tx
        .update(schema.sessions)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(schema.sessions.restaurantId, restaurantId),
            eq(schema.sessions.refreshTokenHash, tokenHash),
            isNull(schema.sessions.revokedAt),
          ),
        )
        .returning({ userId: schema.sessions.userId });

      const revoked = revokedRows[0];
      if (revoked) {
        await this.auditLogService.record(
          { restaurantId, actorUserId: revoked.userId, action: "auth.logout", targetType: "session" },
          tx,
        );
      }
    });
  }

  /** Returns null whether the restaurant or the email didn't match — same "nothing to
   * report" response either way, for the same no-enumeration reason as login(). */
  async requestPasswordReset(params: { restaurantSlug: string; email: string }): Promise<{ resetToken: string } | null> {
    let restaurantId: string;
    try {
      restaurantId = await this.resolveRestaurantId(params.restaurantSlug);
    } catch {
      return null;
    }

    return withTenant(this.db, { restaurantId }, async (tx) => {
      const rows = await tx
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(
          and(
            eq(schema.users.restaurantId, restaurantId),
            eq(schema.users.email, params.email),
            eq(schema.users.status, "active"),
          ),
        );
      const user = rows[0];
      if (!user) return null;

      const resetToken = generateOpaqueToken(restaurantId);
      await tx.insert(schema.passwordResetTokens).values({
        restaurantId,
        userId: user.id,
        tokenHash: hashOpaqueToken(resetToken),
        expiresAt: new Date(Date.now() + this.passwordResetTtlMs),
      });

      return { resetToken };
    });
  }

  async resetPassword(params: { resetToken: string; newPassword: string }): Promise<void> {
    const restaurantId = parseOpaqueTokenRestaurantId(params.resetToken);
    if (!restaurantId) {
      throw new UnauthorizedException(INVALID_RESET_TOKEN);
    }
    const tokenHash = hashOpaqueToken(params.resetToken);

    await withTenant(this.db, { restaurantId }, async (tx) => {
      const rows = await tx
        .select({
          id: schema.passwordResetTokens.id,
          userId: schema.passwordResetTokens.userId,
          expiresAt: schema.passwordResetTokens.expiresAt,
          usedAt: schema.passwordResetTokens.usedAt,
        })
        .from(schema.passwordResetTokens)
        .where(
          and(eq(schema.passwordResetTokens.restaurantId, restaurantId), eq(schema.passwordResetTokens.tokenHash, tokenHash)),
        );

      const resetRow = rows[0];
      if (!resetRow || resetRow.usedAt !== null || resetRow.expiresAt.getTime() < Date.now()) {
        throw new UnauthorizedException(INVALID_RESET_TOKEN);
      }

      const newPasswordHash = await hashPassword(params.newPassword);
      await tx
        .update(schema.users)
        .set({ passwordHash: newPasswordHash, updatedAt: new Date() })
        .where(eq(schema.users.id, resetRow.userId));
      await tx.update(schema.passwordResetTokens).set({ usedAt: new Date() }).where(eq(schema.passwordResetTokens.id, resetRow.id));

      // A password reset must invalidate every existing login — otherwise a stolen
      // session survives the very action meant to kick the attacker out.
      await tx
        .update(schema.sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(schema.sessions.userId, resetRow.userId), isNull(schema.sessions.revokedAt)));

      await this.auditLogService.record(
        { restaurantId, actorUserId: resetRow.userId, action: "auth.password_reset", targetType: "user", targetId: resetRow.userId },
        tx,
      );
    });
  }
}
