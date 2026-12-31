# syntax=docker/dockerfile:1

FROM node:22-alpine AS deps
WORKDIR /app
RUN apk add --no-cache libc6-compat
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-alpine AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN apk add --no-cache libc6-compat
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
RUN apk add --no-cache libc6-compat && npm install -g tsx@4

# Aplikasi Next.js (output standalone) + aset statis
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public

# Worker & skrip (dijalankan dengan tsx; alias @/ dari tsconfig.json)
COPY --from=builder /app/src ./src
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/drizzle ./drizzle
COPY --from=builder /app/tsconfig.json ./tsconfig.json
COPY --from=builder /app/package.json ./package.json
# dependensi lengkap (termasuk untuk worker: postgres, postal-mime, aws-sdk)
COPY --from=deps /app/node_modules ./node_modules

RUN mkdir -p /app/data/storage && chown -R node:node /app
USER node
EXPOSE 3000

# Default: server Next.js + worker antrean dalam satu container.
# Worker & migrasi tetap bisa dijalankan terpisah dengan command berbeda.
CMD ["node", "scripts/start-server.mjs"]
