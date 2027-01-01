FROM node:26-slim AS builder
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci

COPY tsconfig.base.json tsconfig.server.json tsconfig.client.json ./
COPY shared ./shared
COPY server ./server
COPY client ./client

RUN npm run build

FROM node:26-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV CONTENT_DIR=/app/content
ENV DATA_DIR=/app/data

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist
COPY server/db/migrations ./server/db/migrations

RUN mkdir -p /app/data /app/content/chapters /app/content/images

EXPOSE 3000
CMD ["node", "dist/server/index.js"]
