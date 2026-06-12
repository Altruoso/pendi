# Shared dev image for the Pendi API and web client.
# Debian (not alpine) so platform-native binaries (rolldown, esbuild,
# @tailwindcss/oxide, @tauri-apps/cli) resolve cleanly.
FROM node:22-slim

WORKDIR /app

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable && corepack prepare pnpm@10.29.3 --activate

# Copy workspace + per-package manifests first so `pnpm install` is cached
# across source changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json .npmrc ./
COPY apps/pendi/api/package.json ./apps/pendi/api/
COPY apps/pendi/web/package.json ./apps/pendi/web/
COPY apps/pendi/native/package.json ./apps/pendi/native/
COPY packages/ts/types/package.json ./packages/ts/types/
COPY packages/ts/client/package.json ./packages/ts/client/
COPY packages/ts/app-core/package.json ./packages/ts/app-core/
COPY packages/ts/ui/package.json ./packages/ts/ui/
COPY packages/ts/engine/package.json ./packages/ts/engine/
COPY packages/ts/hltb/package.json ./packages/ts/hltb/
COPY packages/ts/presets/package.json ./packages/ts/presets/
COPY packages/ts/data/package.json ./packages/ts/data/
COPY packages/ts/surreal-better-auth/package.json ./packages/ts/surreal-better-auth/

RUN pnpm install --frozen-lockfile

# Copy the rest of the source (node_modules/dist excluded via .dockerignore).
COPY . .

# Pre-build the shared @pendi/* packages so the API and web can resolve them
# on first boot. Their dist/ dirs are kept by anonymous volumes at runtime
# (see docker-compose.yml) so they survive the source bind-mount.
RUN pnpm exec turbo build \
	--filter=@pendi/types \
	--filter=@pendi/client \
	--filter=@pendi/app-core \
	--filter=@pendi/ui \
	--filter=@pendi/engine \
	--filter=@pendi/hltb \
	--filter=@pendi/presets \
	--filter=@pendi/data \
	--filter=@pendi/surreal-better-auth

EXPOSE 3000 5173
