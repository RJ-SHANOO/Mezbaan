# Build from the repo root: docker build -f apps/api-reports/Dockerfile .
#
# Keeps the whole monorepo intact through the final image (full `pnpm prune
# --prod` rather than an isolated `pnpm deploy` extraction) because several
# workspace packages don't declare a "files" field, so an isolated extraction
# would risk silently dropping their dist/ output under the repo's own `dist`
# .gitignore rule. A bigger image is the trade worth taking over that risk.
# Same template as apps/api-pos/Dockerfile, verified there with a real local
# build/run (boots, connects to Postgres and Redis, serves a real 200 from
# /health) — only the filtered package and entrypoint path differ here.
FROM node:20-alpine AS base
RUN corepack enable && corepack prepare pnpm@12.16.1 --activate
WORKDIR /repo

FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@mezbaan/api-reports...
RUN pnpm prune --prod

FROM node:20-alpine AS runtime
WORKDIR /repo
ENV NODE_ENV=production
COPY --from=build /repo .
EXPOSE 3000
CMD ["node", "apps/api-reports/dist/main.js"]
