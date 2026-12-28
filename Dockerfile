# Deep Tree Echo orchestrator
#
#   docker build -t deltecho .
#   docker run --env-file .env -v deltecho-state:/state -p 3000:3000 deltecho

FROM node:22-alpine AS builder
RUN corepack enable
WORKDIR /build

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY packages ./packages
COPY deep-tree-echo-core ./deep-tree-echo-core
COPY dove9 ./dove9
COPY deep-tree-echo-orchestrator ./deep-tree-echo-orchestrator

# The trailing dots include workspace packages that the orchestrator depends on.
# Workspaces left out by .dockerignore are not part of the filter.
RUN pnpm install --frozen-lockfile --filter deep-tree-echo-orchestrator...
RUN pnpm --filter deep-tree-echo-orchestrator... build
RUN pnpm --filter deep-tree-echo-orchestrator --prod deploy /app

FROM node:22-alpine
RUN addgroup -S deltecho && adduser -S -G deltecho deltecho \
  && mkdir /state && chown deltecho:deltecho /state
WORKDIR /app
COPY --from=builder /app ./

USER deltecho
VOLUME /state
ENV NODE_ENV=production \
    DEEP_TREE_ECHO_STATE_DIR=/state \
    DEEP_TREE_ECHO_MILTER_SOCKET=/state/run/milter.sock

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${WEBHOOK_PORT:-3000}/health"

CMD ["node", "dist/bin/daemon.js"]
