# Orchestrator API — multi-stage Dockerfile
# Uses tsx for TypeScript execution (no compile step)
# Stage 1 builds full workspace deps; stage 2 uses `pnpm deploy` to produce a self-contained app.

FROM node:22-alpine AS builder

# Patch CVE-2026-22184 (zlib buffer overflow) — upgrade ahead of base image rebuild
RUN apk update && apk upgrade --no-cache zlib && rm -rf /var/cache/apk/*

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
# Patch both pnpm's executable bundle and its external package from fixed vendor bytes.
COPY tooling/security/patch-pnpm-cross-spawn.mjs /tmp/patch-pnpm-cross-spawn.mjs
RUN npm install -g npm@11.13.0 --ignore-scripts && \
    npm install -g pnpm@10.33.0 --ignore-scripts && \
    npm install --prefix /tmp/pnpm-vendor-fix --ignore-scripts --no-package-lock --no-audit --no-fund cross-spawn@7.1.1 && \
    node /tmp/patch-pnpm-cross-spawn.mjs /usr/local/lib/node_modules/pnpm /tmp/pnpm-vendor-fix/node_modules/cross-spawn && \
    pnpm --version && \
    rm -rf /tmp/pnpm-vendor-fix /tmp/patch-pnpm-cross-spawn.mjs
# npm and corepack only bootstrap pnpm; keep the patched pnpm CLI for build stages.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack && \
    test ! -e /usr/local/lib/node_modules/npm && \
    test ! -e /usr/local/lib/node_modules/corepack && \
    test "$(pnpm --version)" = '10.33.0'

WORKDIR /repo

# Copy full workspace (needed for pnpm deploy to follow workspace links).
# We rely on .dockerignore to exclude node_modules, .git, build artifacts, etc.
COPY . .

# Install all workspace dependencies (no scripts — skips prepare/lefthook hooks).
# Note: avoid BuildKit-only `--mount=type=cache` so this Dockerfile builds on
# classic Docker engines (e.g. `az acr build`).
RUN pnpm install --frozen-lockfile --ignore-scripts

# Produce a self-contained deploy bundle for the orchestrator-api app.
# `pnpm deploy` resolves workspace:* links and copies all required packages
# into /app as a flat node_modules tree.
RUN pnpm deploy --filter @nzila/orchestrator-api --prod=false --legacy --ignore-scripts /app

# ---- Runtime stage ----
FROM node:22-alpine AS runtime

RUN apk update && apk upgrade --no-cache zlib && rm -rf /var/cache/apk/*

WORKDIR /app

COPY --from=builder /app /app

# The runtime runs `node --import tsx` and never invokes a package manager. Remove the
# base image's npm/corepack/yarn so their bundled dependencies (e.g. npm's cross-spawn
# 7.0.6, CVE-2026-137199) are not shipped.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
        /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
        /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-* && \
    node --version && \
    test ! -e /usr/local/lib/node_modules/npm

# Lefthook is a developer git-hook runner the bundle carries as a dev dependency. Its Go binary
# ships HIGH golang stdlib / x/net findings and is never executed in the container.
RUN find /app -name 'lefthook*' -prune -exec rm -rf {} + && \
    test -z "$(find /app -name 'lefthook*' -print -quit)"

# Non-root user
RUN addgroup --system --gid 1001 nzila && \
    adduser --system --uid 1001 orchestrator && \
    chown -R orchestrator:nzila /app
USER orchestrator

ENV NODE_ENV=production
ENV PORT=4000
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD wget --no-verbose --tries=1 --spider http://localhost:4000/health || exit 1

# Bypass the package.json `start` script which uses `node --env-file=.env` —
# Azure Container Apps injects env vars directly, no .env file is present.
CMD ["node", "--import", "tsx", "src/index.ts"]
