import { resolve } from "node:path"
import { defineConfig } from "vitest/config"

export default defineConfig({
  root: resolve(__dirname, "../.."),
  test: {
    name: "agent-releases",
    environment: "node",
    include: [resolve(__dirname, "**/*.test.ts")],
  },
})
