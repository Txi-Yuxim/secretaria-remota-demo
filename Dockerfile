# syntax=docker/dockerfile:1
# Production image (VPS with docker-compose.prod.yml). Not used by the Vercel demo,
# but built in CI to prove the same code runs on an ordinary server.

FROM node:26-alpine AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM base AS prod-deps
COPY package.json package-lock.json ./
# --omit=optional too: @playwright/test is "devOptional" (our dev dependency and an optional peer
# of Next.js), which --omit=dev alone still installs. Nothing the migrator or the worker uses
# is optional (only Next's image binaries and pg-cloudflare are).
RUN npm ci --omit=dev --omit=optional

# One-shot container that applies the SQL migrations, then exits.
FROM base AS migrator
ENV NODE_ENV=production
COPY --from=prod-deps /app/node_modules ./node_modules
COPY package.json ./
COPY drizzle ./drizzle
COPY scripts/migrate.mjs ./scripts/migrate.mjs
USER node
CMD ["node", "scripts/migrate.mjs"]

# Background jobs (JOBS_DRIVER=worker): the TypeScript sources bundled by esbuild into plain
# JavaScript (dist/worker.mjs, dist/reencrypt.mjs); the image keeps only production deps.
FROM base AS worker-builder
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
RUN npm run build:worker

FROM base AS worker
ENV NODE_ENV=production
COPY --from=prod-deps /app/node_modules ./node_modules
COPY package.json ./
COPY --from=worker-builder /app/dist ./dist
USER node
# `docker stop` sends SIGTERM: the worker finishes the current batch, closes the pool, exits 0.
STOPSIGNAL SIGTERM
CMD ["node", "--enable-source-maps", "dist/worker.mjs"]

FROM base AS runner
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public
USER node
EXPOSE 3000
CMD ["node", "server.js"]
