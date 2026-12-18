# One codebase, two images (decision D1):
#   target "api"     → Express API. Small, no browser.
#   target "gateway" → WhatsApp gateway. Adds Chromium for whatsapp-web.js.
# docker-compose.yml picks the target for each service.

# ---------------------------------------------------------------- base
FROM node:22-bookworm-slim AS base
WORKDIR /app
# whatsapp-web.js depends on Puppeteer, which normally downloads its own
# Chromium (~170 MB). We use the system Chromium in the gateway image instead.
ENV PUPPETEER_SKIP_DOWNLOAD=true
# Prisma's migration engine needs OpenSSL, which the slim image doesn't include.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
# The Prisma schema is copied before `npm ci`, whose postinstall step
# generates the Prisma Client from it.
COPY package.json package-lock.json prisma.config.js ./
COPY prisma ./prisma
RUN npm ci
COPY . .

# ----------------------------------------------------------------- api
FROM base AS api
# /data/media is the wa_media volume, mounted read-only here: the API only serves the files.
RUN mkdir -p /data/media && chown -R node:node /app /data/media
USER node
EXPOSE 3000 3001
# node runs directly (not through npm) so SIGTERM reaches it for a clean shutdown.
CMD ["node", "src/api.js"]

# ------------------------------------------------------------- gateway
FROM base AS gateway
# Chromium + fonts (including Arabic) so WhatsApp Web renders correctly.
RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium fonts-liberation fonts-noto-core dumb-init \
  && rm -rf /var/lib/apt/lists/*
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
# Session files live on the wa_auth volume mounted here. Only this image uses it.
RUN mkdir -p /data/wwebjs-auth /data/media && chown -R node:node /app /data/wwebjs-auth /data/media \
  && chmod 700 /data/wwebjs-auth && chmod 750 /data/media
USER node
EXPOSE 3002
# dumb-init forwards stop signals and cleans up Chromium child processes.
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "src/gateway.js"]
