# syntax=docker/dockerfile:1

FROM node:24-slim AS builder

ARG PSB_UI_BASE=/admin/

ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && corepack enable \
  && corepack prepare pnpm@12.14.0 --activate

WORKDIR /build/light-studio

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json tsconfig.json ./
COPY packages ./packages
COPY apps ./apps
COPY .agents ./.agents

RUN pnpm install --frozen-lockfile \
  && PSB_UI_BASE=${PSB_UI_BASE} NODE_ENV=production pnpm --filter @psb/studio build \
  && NODE_ENV=production node apps/studio/scripts/build-server-bundle.mjs --stage-sharp

FROM node:24-slim AS runtime

ARG PSB_UI_BASE=/admin/

RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && git config --system safe.directory /srv/psb/project \
  && git config --system user.name "Light Studio" \
  && git config --system user.email "psb@localhost" \
  && git config --system commit.gpgsign false \
  && mkdir -p /srv/psb/project /srv/psb/web \
  && chown -R node:node /srv/psb/project /srv/psb/web

WORKDIR /app

COPY --from=builder /build/light-studio/apps/studio/dist-server/package.json /app/package.json
COPY --from=builder /build/light-studio/apps/studio/dist-server/server.mjs /app/server/server.mjs
COPY --from=builder /build/light-studio/apps/studio/dist-server/images /app/server/images
COPY --from=builder /build/light-studio/apps/studio/dist-server/node_modules /app/server/node_modules
COPY --from=builder /build/light-studio/apps/studio/dist /app/ui
COPY --from=builder /build/light-studio/apps/studio/scripts/server-password.mjs /app/apps/studio/scripts/server-password.mjs
COPY --from=builder /build/light-studio/apps/site-runtime/style-families /app/style-families
COPY --from=builder /build/light-studio/apps/site-runtime/runtime-vendors /app/runtime-vendors
COPY --from=builder /build/light-studio/.agents /app/.agents

ENV NODE_ENV=production \
    PSB_RUNTIME_MODE=server \
    PSB_AUTH_MODE=server-session \
    PSB_STUDIO_HOST=0.0.0.0 \
    PSB_STUDIO_PORT=4318 \
    PSB_UI_BASE=${PSB_UI_BASE} \
    PSB_UI_DIR=/app/ui \
    PSB_PRODUCTION_STYLE_FAMILIES=/app/style-families \
    PSB_RUNTIME_VENDORS=/app/runtime-vendors \
    PSB_PROJECT_ROOT=/srv/psb/project \
    PSB_WEB_ROOT=/srv/psb/web \
    PSB_KEEP_RELEASES=3 \
    PSB_MAX_UPLOAD_FILE_BYTES=104857600

USER node

EXPOSE 4318

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:4318/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "/app/server/server.mjs"]
