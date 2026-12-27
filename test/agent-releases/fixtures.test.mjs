import assert from "node:assert/strict"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { createProject } from "./create-project.mjs"

for (const name of ["hello", "release-notes"]) {
  test(`create a private ${name} project in a new directory`, async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "b4-fixture-"))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const project = join(dir, "project")
    const marker = await createProject(project, name)
    await assert.rejects(createProject(project, name), { code: "EEXIST" })
    const read = (path) => readFile(join(project, path), "utf8")
    assert.match(await read(`src/app/${name}/index.ts`), /gpt-5\.4-mini/)
    const auth = await read("src/auth.ts")
    assert.match(auth, /reject\(401\)/)
    assert.match(auth, /process\.env\.B4_TRIAL_TOKEN\b/)
    assert.match(auth, /process\.env\.B4_TRIAL_PEER_TOKEN\b/)
    assert.match(await read("src/thread-access.ts"), /ownedThreads\(\)/)
    const file = name === "hello" ? "greet" : "changelog"
    const tool = await read(`src/app/${name}/tools/${file}.ts`)
    assert.ok(tool.includes(marker))
    assert.ok(tool.includes(name === "hello" ? "Hello," : "Fixed import retries"))
    assert.equal(JSON.parse(await read("package.json")).dependencies["@b4run/sdk"], "0.15.16")
    const lock = JSON.parse(await read("package-lock.json"))
    assert.equal(lock.packages[""].name, `b4-trial-${name}`)
    const projectManifest = JSON.parse(await read("package.json"))
    assert.equal(projectManifest.scripts.typecheck, "tsc --noEmit")
    assert.deepEqual(projectManifest.devDependencies, lock.packages[""].devDependencies)
    assert.deepEqual(JSON.parse(await read("tsconfig.json")).compilerOptions.types, ["node"])
    assert.deepEqual(
      lock.packages[""].dependencies,
      JSON.parse(await read("package.json")).dependencies,
    )
  })
}
