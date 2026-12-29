import { defineConfig } from "vitest/config"
import { BaseSequencer, type TestSpecification } from "vitest/node"
import { scheduleDockerSmoke } from "./test/k8s-compat/source-order.ts"

class SourceSequencer extends BaseSequencer {
  override async sort(files: TestSpecification[]) {
    return scheduleDockerSmoke(await super.sort(files))
  }
}

export default defineConfig({
  // Parent-side preparation invalidates rebuilt modules explicitly. Watching
  // these outputs would schedule another preparation while one is in flight.
  server: { watch: { ignored: ["**/packages/*/dist/**"] } },
  test: {
    ...(process.env.GITHUB_ACTIONS === "true" && process.platform === "linux"
      ? { sequence: { sequencer: SourceSequencer } }
      : {}),
    projects: [
      "./apps/web/vitest.config.ts",
      "./packages/ag-ui/vitest.config.ts",
      "./packages/ag-ui/vitest.angular.config.ts",
      "./packages/cli/vitest.config.ts",
      "./packages/core/vitest.config.ts",
      "./packages/create-b4-app/vitest.config.ts",
      "./packages/devkit/vitest.config.ts",
      "./packages/evals/vitest.config.ts",
      "./packages/inspector/vitest.components.config.ts",
      "./packages/inspector/vitest.e2e.config.ts",
      "./packages/langchain/vitest.config.ts",
      "./packages/langgraph/vitest.config.ts",
      "./packages/memory-pgvector/vitest.config.ts",
      "./packages/memory/vitest.config.ts",
      "./packages/permissions/vitest.config.ts",
      "./packages/postgres-storage/vitest.config.ts",
      "./packages/sandbox/vitest.config.ts",
      "./packages/sdk/vitest.config.ts",
      "./packages/sqlite-storage/vitest.config.ts",
      "./packages/testing/vitest.config.ts",
      "./packages/vite-plugin/vitest.config.ts",
      "./packages/workspace/vitest.config.ts",
      "./scripts/posthog/vitest.config.ts",
      "./test/agent-protocol/vitest.config.ts",
      "./test/agent-releases/vitest.config.ts",
      "./test/k8s-compat/vitest.config.ts",
      "./test/code-fixer/vitest.config.ts",
      "./examples/chat/server/vitest.config.ts",
      "./examples/navlog/server/vitest.config.ts",
      "./examples/code-fixer/server/vitest.config.ts",
      "./examples/software-factory/server/vitest.config.ts",
      "./examples/software-factory/controller/vitest.config.ts",
      "./examples/navlog/web/vitest.config.ts",
      "./test/security-dependencies/vitest.config.ts",
    ],
  },
})
