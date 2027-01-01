import { type ChildProcess, spawn } from "node:child_process"
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { type AddressInfo, createServer } from "node:net"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { afterEach, expect, it, vi } from "vitest"
import { runBuildCommand } from "../src/commands/build.ts"

const packages = resolve(import.meta.dirname, "../..")
const cleanup: Array<() => unknown> = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const { port } = server.address() as AddressInfo
  await new Promise((done) => server.close(done))
  return port
}

it("exits the built server on SIGTERM while route code still holds the event loop", async () => {
  const appRoot = await realpath(await mkdtemp(join(tmpdir(), "b4-node-shutdown-")))
  cleanup.push(() => rm(appRoot, { force: true, recursive: true, maxRetries: 5 }))
  for (const [path, source] of Object.entries({
    "package.json": '{"type":"module"}\n',
    "b4.config.ts": "export default {}\n",
    "src/app/job/index.ts":
      "export const workflow = async () => { setInterval(() => {}, 1_000); return { ok: true } }\n",
  })) {
    await mkdir(dirname(join(appRoot, path)), { recursive: true })
    await writeFile(join(appRoot, path), source)
  }
  await mkdir(join(appRoot, "node_modules/@b4run"), { recursive: true })
  for (const name of ["cli", "sdk"])
    await symlink(join(packages, name), join(appRoot, "node_modules/@b4run", name), "dir")
  await runBuildCommand({ clean: true, cwd: appRoot }, { stderr: () => {}, stdout: () => {} })

  const port = await freePort()
  const child: ChildProcess = spawn(process.execPath, [join(appRoot, ".b4/build/server.mjs")], {
    cwd: appRoot,
    env: { ...process.env, HOST: "127.0.0.1", PORT: String(port) },
    stdio: "ignore",
  })
  const exited = new Promise<number | null>((done) => child.once("exit", done))
  cleanup.push(async () => {
    child.kill("SIGKILL")
    await exited
  })
  const origin = `http://127.0.0.1:${port}`
  await vi.waitFor(async () => expect((await fetch(`${origin}/healthz`)).ok).toBe(true), {
    timeout: 60_000,
    interval: 100,
  })
  const ran = await fetch(`${origin}/runs/wait`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ agent_id: "/job#workflow", input: {} }),
  })
  expect(await ran.json()).toMatchObject({ run: { status: "success" } })

  child.kill("SIGTERM")
  const gaveUp = new Promise((done) => setTimeout(done, 20_000, "still running"))
  expect(await Promise.race([exited, gaveUp])).toBe(0)
}, 120_000)
