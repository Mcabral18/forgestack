# syntax=docker/dockerfile:1
# Production image for the ForgeStack API. Build from the repository root:
#   docker build -f apps/api/Dockerfile -t forgestack-api .
# Build and runtime stages use the same Debian base (same libc), as STACK.md C8 requires.
ARG NODE_IMAGE=node:26.15-trixie-slim

# ---- base: Node + pnpm -----------------------------------------------------------------
FROM ${NODE_IMAGE} AS base
ENV CI=true
RUN npm install -g pnpm@12.28.0 --no-fund --no-audit
WORKDIR /repo
# Manifests only, so dependency layers stay cached while source changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

# ---- build: compile shared + api -------------------------------------------------------
FROM base AS build
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages/shared/ packages/shared/
COPY apps/api/ apps/api/
RUN pnpm --filter "@forgestack/api..." build

# ---- prod-deps: production dependencies only -------------------------------------------
FROM base AS prod-deps
RUN pnpm install --frozen-lockfile --prod --filter "@forgestack/api..."

# ---- runtime: minimal, non-root, read-only application files ---------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000
WORKDIR /app
# Files stay owned by root: the non-root runtime user can read but not modify them.
COPY --from=prod-deps /repo/package.json ./package.json
COPY --from=prod-deps /repo/node_modules ./node_modules
COPY --from=prod-deps /repo/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=prod-deps /repo/apps/api/node_modules ./apps/api/node_modules
COPY --from=build /repo/packages/shared/package.json ./packages/shared/package.json
COPY --from=build /repo/packages/shared/dist ./packages/shared/dist
COPY --from=build /repo/apps/api/package.json ./apps/api/package.json
COPY --from=build /repo/apps/api/dist ./apps/api/dist

USER node
WORKDIR /app/apps/api
EXPOSE 3000
CMD ["node", "dist/server.js"]
