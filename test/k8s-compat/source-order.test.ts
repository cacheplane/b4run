import { expect, test } from "vitest"
import { scheduleDockerSmoke } from "./source-order.ts"

const spec = (name: string, file: string) => ({
  project: { name },
  moduleId: `/repo/${file}`,
})
const cliA = spec("@b4run/cli", "test/a.test.ts")
const cliB = spec("@b4run/cli", "test/b.test.ts")
const core = spec("@b4run/core", "test/core.test.ts")
const smoke = spec("k8s-compat", "test/k8s-compat/assert-docker-smoke.test.ts")
const sibling = spec("k8s-compat", "test/k8s-compat/probes.test.ts")
const later = spec("software-factory-controller", "test/cli.test.ts")

test("schedules only Docker smoke immediately after the last CLI file", () => {
  const ordered = [cliB, cliA, core, sibling, smoke, later]
  const result = scheduleDockerSmoke(ordered)
  expect(result).toEqual([cliB, cliA, smoke, core, sibling, later])
  expect(ordered).toEqual([cliB, cliA, core, sibling, smoke, later])
  expect(result.every((file) => ordered.includes(file))).toBe(true)
})

test("preserves filtered runs, existing priority and similarly named files", () => {
  const other = spec("other", "test/k8s-compat/assert-docker-smoke.test.ts")
  for (const ordered of [
    [],
    [core, smoke],
    [cliA, core, sibling],
    [cliB, core, other],
    [smoke, cliB, core],
    [cliA, smoke, sibling],
  ]) {
    expect(scheduleDockerSmoke(ordered)).toEqual(ordered)
  }
})
