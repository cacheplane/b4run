ARG BASE_IMAGE=node:24-slim
ARG PLATFORM=linux/arm64
FROM --platform=${PLATFORM} ${BASE_IMAGE}
ARG PNPM_VERSION
# git for the workspace baseline; pnpm via npm, not corepack, because corepack caches the
# binary in the enabling user's home and the container runs as `node` with no network.
# git is resolved by apt at build time and is not part of the recorded image inputs; an
# accepted gap, recorded in the rung 2 spec's risks.
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/* \
 && npm install -g pnpm@${PNPM_VERSION}
WORKDIR /opt/targets/devkit
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
# The pinned imageContext contains only devkit's manifest and the full config-typescript
# sibling under packages/. Match target:init's COPY so BuildKit can reuse the install below.
COPY packages packages
# The workspace uses the hoisted node_modules. Remove the build-only pnpm
# store before Docker snapshots this layer, including its index and hardlinks.
RUN pnpm install --frozen-lockfile --filter @b4run/devkit... --ignore-scripts --config.node-linker=hoisted \
    --store-dir=/root/b4-devkit-build-store \
 && rm -rf /root/b4-devkit-build-store \
 && chmod -R a+rX /opt/targets/devkit
# vite bundles a TypeScript config to a temp file under the NEAREST node_modules, which here
# is the image's read-only one, and it only tolerates EACCES there. Point that one scratch
# directory at /tmp, which the sandbox mounts as a writable tmpfs.
RUN ln -s /tmp /opt/targets/devkit/node_modules/.vite-temp
USER node
WORKDIR /workspace
