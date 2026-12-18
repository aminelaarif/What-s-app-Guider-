# Same image runs both the API and the WhatsApp gateway (see docker-compose.yml).
# Milestone M3 switches the base to a Debian image and adds Chromium for whatsapp-web.js.
FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# Run as the unprivileged "node" user that ships with the image, never as root.
RUN mkdir -p /data/wwebjs-auth && chown -R node:node /app /data/wwebjs-auth
USER node

EXPOSE 3000 3001 3002
CMD ["npm", "run", "start:api"]
