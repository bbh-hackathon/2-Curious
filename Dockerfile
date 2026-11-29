# syntax=docker/dockerfile:1

# Build stage runs on the build machine's own CPU (no emulation: esbuild/vite
# crash under amd64 emulation on Apple Silicon). Its output is plain JS.
FROM --platform=$BUILDPLATFORM node:22-slim AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY server/package.json ./server/
COPY client/package.json ./client/

RUN npm ci

COPY shared ./shared
COPY server ./server
COPY client ./client

# F13 picture cache (demo wishes load instantly); empty on a clean checkout
RUN mkdir -p server/.cache/f13

RUN npm run typecheck && npm run build

FROM node:22-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY server/package.json ./server/
COPY client/package.json ./client/

RUN npm ci --omit=dev --workspace=shared --workspace=server --include-workspace-root=false \
    && npm cache clean --force

COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/client/dist ./client/dist
COPY --from=builder /app/server/.cache ./server/.cache

RUN chown -R node:node /app
USER node

EXPOSE 8080

CMD ["node", "server/dist/index.js"]
