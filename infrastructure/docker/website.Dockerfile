FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/ui/package.json ./packages/ui/package.json
COPY apps/website/package.json ./apps/website/package.json
RUN pnpm install --frozen-lockfile --filter @saas/website...

FROM deps AS build
ARG NEXT_PUBLIC_PLATFORM_BASE_DOMAIN
ARG NEXT_PUBLIC_PLATFORM_PARENT_DOMAIN
ARG NEXT_PUBLIC_PLATFORM_TENANT_SUBDOMAIN_BASE
ARG NEXT_PUBLIC_PLATFORM_PROTOCOL=https
ARG NEXT_PUBLIC_WEBSITE_URL
ARG NEXT_PUBLIC_PORTAL_URL
ARG NEXT_PUBLIC_ADMIN_URL
ARG NEXT_PUBLIC_API_BASE_URL
ENV NEXT_PUBLIC_PLATFORM_BASE_DOMAIN=$NEXT_PUBLIC_PLATFORM_BASE_DOMAIN
ENV NEXT_PUBLIC_PLATFORM_PARENT_DOMAIN=$NEXT_PUBLIC_PLATFORM_PARENT_DOMAIN
ENV NEXT_PUBLIC_PLATFORM_TENANT_SUBDOMAIN_BASE=$NEXT_PUBLIC_PLATFORM_TENANT_SUBDOMAIN_BASE
ENV NEXT_PUBLIC_PLATFORM_PROTOCOL=$NEXT_PUBLIC_PLATFORM_PROTOCOL
ENV NEXT_PUBLIC_WEBSITE_URL=$NEXT_PUBLIC_WEBSITE_URL
ENV NEXT_PUBLIC_PORTAL_URL=$NEXT_PUBLIC_PORTAL_URL
ENV NEXT_PUBLIC_ADMIN_URL=$NEXT_PUBLIC_ADMIN_URL
ENV NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL
ENV NEXT_TELEMETRY_DISABLED=1
COPY tsconfig.base.json ./
COPY packages/ui ./packages/ui
COPY apps/website ./apps/website
RUN pnpm --filter @saas/website build

FROM node:22-alpine AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=8080
WORKDIR /app
COPY --from=build --chown=node:node /app/apps/website/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/website/.next/static ./apps/website/.next/static
COPY --from=build --chown=node:node /app/apps/website/public ./apps/website/public
USER node
EXPOSE 8080
CMD ["node", "apps/website/server.js"]
