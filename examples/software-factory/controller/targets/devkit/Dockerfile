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
# The devkit pins share the root inputs. With the hoisted linker the root
# install materializes the dependency tree once, before package versions vary.
# Set its permissions here to avoid copying the entire tree into each pin's layer.
RUN pnpm install --frozen-lockfile --ignore-scripts --config.node-linker=hoisted \
 && chmod -R a+rX /opt/targets/devkit
# The pinned imageContext contains only devkit's manifest and the full config-typescript
# sibling under packages/. Match target:init's COPY so BuildKit can reuse the install below.
COPY packages packages
# Still verify each pin's actual manifests against the lockfile and link its workspace.
RUN pnpm install --frozen-lockfile --filter @b4run/devkit... --ignore-scripts --config.node-linker=hoisted \
 && chmod -R a+rX /opt/targets/devkit/packages
# vite bundles a TypeScript config to a temp file under the NEAREST node_modules, which here
# is the image's read-only one, and it only tolerates EACCES there. Point that one scratch
# directory at /tmp, which the sandbox mounts as a writable tmpfs.
RUN ln -s /tmp /opt/targets/devkit/node_modules/.vite-temp
USER node
WORKDIR /workspace
