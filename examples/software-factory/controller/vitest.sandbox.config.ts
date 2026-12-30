import { availableParallelism } from "node:os"
import { defineConfig } from "vitest/config"

// These lanes consume the prepared images by id. Each owns its temporary
// state, verifier sessions and any loopback listeners. Use isolated forks
// because the configured catalog, image registry and environment are global.
const independent = [
  "test/devkit-end-to-end.integration.test.ts",
  "test/drafter-resolver.integration.test.ts",
  "test/end-to-end.integration.test.ts",
  "test/intake-oracle.integration.test.ts",
  "test/target-devkit.integration.test.ts",
]
const overlap =
  process.env.GITHUB_ACTIONS === "true" &&
  process.env.FACTORY_TEST_CLI_TARGET !== "1" &&
  availableParallelism() >= 4

const shared = {
  testTimeout: 300_000,
  hookTimeout: 300_000,
  setupFiles: ["test/setup-lane-images.ts"],
  // A spawned CLI inherits this too. Never load a developer's live .factory.
  env: { FACTORY_CONFIG: "none" },
}
const serial = {
  ...shared,
  name: "software-factory-controller-docker",
  include: ["test/**/*.integration.test.ts"],
  fileParallelism: false,
}

export default defineConfig({
  test: {
    // Prepare one registry before either group starts, and tear it down once.
    globalSetup: ["test/lane-images.global.ts"],
    ...(overlap
      ? {
          projects: [
            {
              test: {
                ...shared,
                name: "software-factory-controller-docker-isolated",
                include: independent,
                pool: "forks" as const,
                isolate: true,
                maxWorkers: 2,
                sequence: { groupOrder: 1 },
              },
            },
            // Keep tag mutations, measurements, timed tamper checks and any
            // new files alone, after all the independent files have finished.
            { test: { ...serial, exclude: independent, sequence: { groupOrder: 2 } } },
          ],
        }
      : serial),
  },
})
