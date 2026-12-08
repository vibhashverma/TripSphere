# Booking API and Worker share this image (different command). Build context = repo root.
FROM node:26-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/booking-api/package.json apps/booking-api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev -w apps/booking-api -w apps/worker --include-workspace-root=false
RUN mkdir -p apps/booking-api/node_modules   # holds packages npm could not hoist

FROM node:26-alpine
ENV NODE_ENV=production
WORKDIR /app
RUN addgroup -S app && adduser -S app -G app
COPY --from=deps /app/node_modules ./node_modules
COPY apps/booking-api ./apps/booking-api
COPY --from=deps /app/apps/booking-api/node_modules ./apps/booking-api/node_modules
COPY apps/worker ./apps/worker
COPY database ./database
COPY docs/api ./docs/api
USER app
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=5 CMD wget -qO- http://127.0.0.1:4000/ready || exit 1
# Node handles SIGTERM itself (graceful shutdown in server.ts)
CMD ["node_modules/.bin/tsx", "apps/booking-api/src/server.ts"]
