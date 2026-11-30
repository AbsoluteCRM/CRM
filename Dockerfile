# syntax=docker/dockerfile:1
# Production image for the TanStack Start + Nitro app.
# VITE_* values are baked into the client bundle at build time, so pass them
# as build args. Server secrets are NOT build args: pass them at runtime.

FROM node:22-slim AS build
RUN corepack enable
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

COPY . .

ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_PUBLISHABLE_KEY
ARG VITE_APP_TITLE
ARG VITE_GOOGLE_MAPS_API_KEY
ARG VITE_TURNSTILE_SITE_KEY
ARG VITE_GEOAPIFY_API_KEY
ARG VITE_MAP_PROVIDER
ARG VITE_MAP_API_KEY
ARG VITE_SENTRY_DSN
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL \
    VITE_SUPABASE_PUBLISHABLE_KEY=$VITE_SUPABASE_PUBLISHABLE_KEY \
    VITE_APP_TITLE=$VITE_APP_TITLE \
    VITE_GOOGLE_MAPS_API_KEY=$VITE_GOOGLE_MAPS_API_KEY \
    VITE_TURNSTILE_SITE_KEY=$VITE_TURNSTILE_SITE_KEY \
    VITE_GEOAPIFY_API_KEY=$VITE_GEOAPIFY_API_KEY \
    VITE_MAP_PROVIDER=$VITE_MAP_PROVIDER \
    VITE_MAP_API_KEY=$VITE_MAP_API_KEY \
    VITE_SENTRY_DSN=$VITE_SENTRY_DSN
RUN pnpm build

FROM node:22-slim AS runtime
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0
WORKDIR /app
# .output is self-contained (Nitro bundles its own node_modules).
COPY --from=build --chown=node:node /app/.output ./.output
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/sign-in').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--import", "./.output/server/instrument.server.mjs", ".output/server/index.mjs"]
