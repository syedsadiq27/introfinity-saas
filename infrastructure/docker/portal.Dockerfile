FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/ui/package.json ./packages/ui/package.json
COPY packages/api-client/package.json ./packages/api-client/package.json
COPY apps/portal/package.json ./apps/portal/package.json
RUN pnpm install --frozen-lockfile --filter @saas/portal...

FROM deps AS build
ENV NEXT_TELEMETRY_DISABLED=1
COPY tsconfig.base.json ./
COPY packages/ui ./packages/ui
COPY packages/api-client ./packages/api-client
COPY apps/portal ./apps/portal
RUN pnpm --filter @saas/portal build

FROM node:22-alpine AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=8080
WORKDIR /app
COPY --from=build --chown=node:node /app/apps/portal/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/portal/.next/static ./apps/portal/.next/static
COPY --from=build --chown=node:node /app/apps/portal/public ./apps/portal/public
USER node
EXPOSE 8080
CMD ["node", "apps/portal/server.js"]
