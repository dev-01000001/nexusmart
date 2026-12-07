# Multi-stage build for NexusMart Telegram alert relay
FROM node:22-alpine AS builder

WORKDIR /src
COPY server.mjs /src/server.mjs

FROM node:22-alpine AS runner

WORKDIR /app

COPY --from=builder /src/server.mjs /app/server.mjs

ENV NODE_ENV=production \
    PORT=8099

USER 1000:1000

EXPOSE 8099

HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=5 \
  CMD wget -qO- http://127.0.0.1:${PORT}/healthz || exit 1

CMD ["node", "/app/server.mjs"]
