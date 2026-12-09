import "reflect-metadata";
import { NestFactory, Reflector } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import type { Database } from "@mezbaan/db";
import {
  createLogger,
  DATABASE,
  DEV_JWT_SECRET,
  ensureDefaultMetrics,
  GlobalExceptionFilter,
  initSentry,
  PermissionGuard,
  PermissionsService,
  PinoNestLogger,
  registerMetricsHooks,
  SuperAdminNoticeInterceptor,
  TenantContextGuard,
} from "@mezbaan/nest-core";
import { AppModule } from "./app.module.js";

const SERVICE_NAME = "api-public";
const DEFAULT_PORT = 3003;

async function bootstrap(): Promise<void> {
  const logger = createLogger({ serviceName: SERVICE_NAME });
  initSentry({ serviceName: SERVICE_NAME, logger });
  ensureDefaultMetrics(SERVICE_NAME);

  // qrToken route params are `<restaurantId>.<64-char hex>` (opaque-token.ts) — always
  // 101 chars, over Fastify's default 100-char maxParamLength, so every real QR scan
  // would 414 at the framework level before reaching QrOrderingController.
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter({ maxParamLength: 200 }), {
    logger: new PinoNestLogger({ serviceName: SERVICE_NAME }),
  });

  // apps/web (a browser SPA, a different origin) calls this API directly for the
  // public restaurant site (P4-03) — without this, every request fails the browser's
  // CORS preflight before it even reaches a guard. No credentials used, so no need
  // for origin-reflecting/credentialed CORS. Matches api-admin's own main.ts.
  app.enableCors({
    origin: (process.env.CORS_ORIGIN ?? "http://localhost:5173").split(","),
    methods: ["GET", "POST"],
  });

  app.useGlobalFilters(new GlobalExceptionFilter(logger));
  // Order matters: PermissionGuard reads getTenantContext(), which TenantContextGuard
  // must have already populated for this request.
  app.useGlobalGuards(
    new TenantContextGuard({ secret: process.env.JWT_SECRET ?? DEV_JWT_SECRET }),
    new PermissionGuard(new PermissionsService(app.get<Database>(DATABASE)), app.get(Reflector)),
  );
  // P3-40: the "clear visible notice" header — see the interceptor's own docs.
  app.useGlobalInterceptors(new SuperAdminNoticeInterceptor());
  registerMetricsHooks(app.getHttpAdapter().getInstance());

  const port = Number(process.env.PORT ?? DEFAULT_PORT);
  await app.listen(port, "0.0.0.0");
  logger.info({ port }, `${SERVICE_NAME} listening`);
}

bootstrap().catch((error: unknown) => {
  console.error("Fatal startup error", error);
  process.exit(1);
});
