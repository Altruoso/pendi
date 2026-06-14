# Shared dev image for the Pendi API and web client.
# Debian (not alpine) so platform-native binaries (rolldown, esbuild,
# @tailwindcss/oxide, @tauri-apps/cli) resolve cleanly.
FROM node:22-slim

WORKDIR /app

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable && corepack prepare pnpm@10.29.3 --activate

# Warm the pnpm store from the lockfile alone. `pnpm fetch` reads only
# pnpm-lock.yaml — no per-package manifest enumeration to keep in sync (the
# old hand-maintained COPY list silently dropped new packages like
# @pendi/agent, breaking the frozen-lockfile install). This layer stays cached
# until dependencies change, so source edits never trigger a re-fetch.
COPY pnpm-lock.yaml ./
RUN pnpm fetch

# Bring in the full workspace (node_modules/dist/build excluded via
# .dockerignore) and link everything from the warm store, offline.
COPY . .
RUN pnpm install --frozen-lockfile --offline

# The shared @pendi/* packages are NOT pre-built into the image. The one-shot
# `packages` service (see docker-compose.yml) builds them into the bind-mounted
# source on every `docker compose up`, so they are always fresh and any
# newly-added package is picked up automatically — no per-package wiring here.

EXPOSE 3000 5173
