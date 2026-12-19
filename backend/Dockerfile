# One codebase, two images (decision D1):
#   target "api"     → Express API. Small, no browser.
#   target "gateway" → WhatsApp gateway. Uses Baileys (no browser) by default;
#                      build with INSTALL_CHROMIUM=true only for WA_PROVIDER=wwebjs.
# docker-compose.yml picks the target for each service.

# ---------------------------------------------------------------- base
FROM node:22-bookworm-slim AS base
WORKDIR /app
# whatsapp-web.js (the old, optional provider) depends on Puppeteer, which
# normally downloads its own Chromium (~170 MB). Never download it.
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
# Baileys talks to WhatsApp over a WebSocket: no browser needed.
# Chromium (+ fonts, including Arabic) is only installed for the old
# whatsapp-web.js provider: docker compose build --build-arg INSTALL_CHROMIUM=true
ARG INSTALL_CHROMIUM=false
RUN apt-get update \
  && apt-get install -y --no-install-recommends dumb-init \
  && if [ "$INSTALL_CHROMIUM" = "true" ]; then \
       apt-get install -y --no-install-recommends chromium fonts-liberation fonts-noto-core; \
     fi \
  && rm -rf /var/lib/apt/lists/*
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
# Baileys keeps each number's login in a small SQLite file (Node's built-in
# node:sqlite). Node 22 prints an "experimental feature" warning for it; hide it.
ENV NODE_OPTIONS=--disable-warning=ExperimentalWarning
# Session files live on the wa_auth volume mounted here. Only this image uses it.
RUN mkdir -p /data/wwebjs-auth /data/media && chown -R node:node /app /data/wwebjs-auth /data/media \
  && chmod 700 /data/wwebjs-auth && chmod 750 /data/media
USER node
EXPOSE 3002
# dumb-init forwards stop signals (and cleans up Chromium child processes if used).
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "src/gateway.js"]
