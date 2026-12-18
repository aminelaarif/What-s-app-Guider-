# Development image: runs the Vite dev server with hot reload.
# A production image (static build served by nginx) comes in milestone M14.
FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN chown -R node:node /app
USER node

EXPOSE 5173
CMD ["npm", "run", "dev"]
