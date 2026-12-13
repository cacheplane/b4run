import { EventEmitter } from "node:events"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { type AddressInfo, createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PassThrough, Writable } from "node:stream"
import { afterEach, describe, expect, it } from "vitest"
import type { WorkOrderRow } from "../src/lib/domain/work-order.ts"
import { parseFactoryConfig } from "../src/lib/operator/factory-config.ts"
import {
  acquireLock,
  appProcesses,
  commandOf,
  type DownDeps,
  dotenvCandidates,
  down,
  followLines,
  lineWriter,
  openaiKeyFor,
  ownSubprocessEnv,
  preflight,
  stopOnSignals,
  UP,
  type UpDeps,
  up,
  workerTokenFor,
} from "../src/lib/operator/up.ts"
import { openRegistry } from "../src/lib/registry/db.ts"
import { createWorkOrderStore } from "../src/lib/registry/work-orders.ts"

const KEY = "sk-not-a-real-key-for-tests"
let dir: string | undefined
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true })
  dir = undefined
})
const fresh = (ports = { controller: 47300, builder: 47100, drafter: 47200 }) => {
  const root = mkdtempSync(join(tmpdir(), "factory-up-"))
  dir = root
  return parseFactoryConfig(
    {
      state: join(root, "state"),
      controller: { port: ports.controller },
      builder: { port: ports.builder },
      drafter: { port: ports.drafter },
    },
    join(root, "factory.config.ts"),
  )
}
/** Three ports free on loopback right now, chosen by the kernel: two runs never share them. */
async function freePorts(): Promise<{ controller: number; builder: number; drafter: number }> {
  const servers = [createServer(), createServer(), createServer()]
  const ports = await Promise.all(
    servers.map(
      (server) =>
        new Promise<number>((done, fail) => {
          server.once("error", fail)
          server.listen(0, "127.0.0.1", () => done((server.address() as AddressInfo).port))
        }),
    ),
  )
  await Promise.all(servers.map((server) => new Promise((done) => server.close(done))))
  const [controller, builder, drafter] = ports as [number, number, number]
  return { controller, builder, drafter }
}
const deps = (patch: Partial<UpDeps> = {}): UpDeps => ({
  env: { OPENAI_API_KEY: KEY },
  dotenvPaths: [join(dir ?? tmpdir(), ".env")],
  checkoutLock: join(dir ?? tmpdir(), ".up.lock"),
  docker: { info: async () => undefined, imagePresent: async () => true },
  drafterImage: `node:24-slim@sha256:${"0".repeat(64)}`,
  portFree: async () => true,
  launch: (name, _cwd, port) => ({
    command: process.execPath,
    args: ["-e", "", name, String(port)],
  }),
  fetch,
  out: () => undefined,
  readyTimeoutMs: 5_000,
  stopTimeoutMs: 2_000,
  ...patch,
})

describe("the worker token", () => {
  it("is generated when unset: 64 hex, different every start", () => {
    const a = workerTokenFor({})
    expect(a).toMatchObject({ source: "generated" })
    expect(a.token).toMatch(/^[a-f0-9]{64}$/)
    expect(workerTokenFor({}).token).not.toBe(a.token)
  })
  it("is the operator's when set, checked as the workers check it", () => {
    expect(workerTokenFor({ FACTORY_WORKER_TOKEN: "t".repeat(32) })).toEqual({
      token: "t".repeat(32),
      source: "environment",
    })
    expect(() => workerTokenFor({ FACTORY_WORKER_TOKEN: "short" })).toThrow(/at least 32/)
    expect(() => workerTokenFor({ FACTORY_WORKER_TOKEN: `${"t".repeat(32)} x` })).toThrow(
      /whitespace/,
    )
  })
})

describe("the model key", () => {
  it("comes from the environment, else only its own line of the first .env that exists", () => {
    const root = mkdtempSync(join(tmpdir(), "factory-up-"))
    dir = root
    const linked = join(root, "linked.env") // a linked worktree's: absent
    const main = join(root, "main.env") // the main worktree's
    const paths = [linked, main]
    expect(openaiKeyFor({ OPENAI_API_KEY: KEY }, paths)).toEqual({
      key: KEY,
      source: "the environment",
    })
    expect(openaiKeyFor({}, paths)).toBeUndefined()
    writeFileSync(main, `OTHER_SECRET=nope\nexport OPENAI_API_KEY="${KEY}"\n`)
    expect(openaiKeyFor({}, paths)).toEqual({ key: KEY, source: main })
    writeFileSync(main, "OPENAI_API_KEY=\n")
    expect(openaiKeyFor({}, paths)).toBeUndefined()
  })

  it("reads a .env line as dotenv does: a comment tail, either quote, CRLF", () => {
    const root = mkdtempSync(join(tmpdir(), "factory-up-"))
    dir = root
    const path = join(root, ".env")
    const read = (text: string) => {
      writeFileSync(path, text)
      return openaiKeyFor({}, [path])?.key
    }
    expect(read(`OPENAI_API_KEY=${KEY} # the team's key\n`)).toBe(KEY)
    expect(read(`OPENAI_API_KEY=${KEY}\t#tabbed comment\n`)).toBe(KEY)
    expect(read(`OPENAI_API_KEY='${KEY}'\n`)).toBe(KEY)
    expect(read(`OPENAI_API_KEY="${KEY}"  # quoted, then a comment\n`)).toBe(KEY)
    expect(read(`A=1\r\nOPENAI_API_KEY=${KEY}\r\nB=2\r\n`)).toBe(KEY)
    expect(read(`OPENAI_API_KEY="${KEY}"\r\n`)).toBe(KEY)
    // A # with no space before it is part of the value, as dotenv reads it.
    expect(read(`OPENAI_API_KEY=${KEY}#x\n`)).toBe(`${KEY}#x`)
    expect(read("OPENAI_API_KEY= # nothing yet\n")).toBeUndefined()
  })

  it("refuses a .env value with whitespace or a stray quote, never echoing it", () => {
    const root = mkdtempSync(join(tmpdir(), "factory-up-"))
    dir = root
    const path = join(root, ".env")
    for (const line of [
      `OPENAI_API_KEY=${KEY} trailing-word`,
      `OPENAI_API_KEY="${KEY}`,
      `OPENAI_API_KEY=${KEY}'`,
      `OPENAI_API_KEY="${KEY}'`,
      `OPENAI_API_KEY='${KEY}"`,
      `OPENAI_API_KEY="sk-not-a-real "key""`,
      `OPENAI_API_KEY="${KEY} inner space"`,
    ]) {
      writeFileSync(path, `${line}\n`)
      let thrown: unknown
      try {
        openaiKeyFor({}, [path])
      } catch (error) {
        thrown = error
      }
      expect(thrown, line).toBeInstanceOf(Error)
      const text = (thrown as Error).message
      expect(text).toContain(path)
      expect(text).toMatch(/whitespace or a stray quote/)
      expect(text).not.toContain(KEY)
      expect(text).not.toContain("sk-not-a-real")
    }
  })

  it("refuses a backtick-quoted value, which dotenv would unquote and this reader would not", () => {
    const root = mkdtempSync(join(tmpdir(), "factory-up-"))
    dir = root
    const path = join(root, ".env")
    for (const line of [`OPENAI_API_KEY=\`${KEY}\``, `OPENAI_API_KEY=${KEY}\``]) {
      writeFileSync(path, `${line}\n`)
      expect(() => openaiKeyFor({}, [path]), line).toThrow(path)
      try {
        openaiKeyFor({}, [path])
      } catch (error) {
        expect((error as Error).message).not.toContain(KEY)
      }
    }
  })

  it("refuses a .env with two OPENAI_API_KEY lines, naming the file and never a value", () => {
    const root = mkdtempSync(join(tmpdir(), "factory-up-"))
    dir = root
    const path = join(root, ".env")
    // dotenv keeps the last, this reader would keep the first: neither guess is safe.
    writeFileSync(path, `OPENAI_API_KEY=${KEY}\nA=1\nexport OPENAI_API_KEY=sk-other-not-real\n`)
    let thrown: unknown
    try {
      openaiKeyFor({}, [path])
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(Error)
    const text = (thrown as Error).message
    expect(text).toContain(path)
    expect(text).toMatch(/more than one OPENAI_API_KEY line/)
    expect(text).not.toContain(KEY)
    expect(text).not.toContain("sk-other")
  })

  it("looks in this checkout, then the main worktree, never FACTORY_REPO_ROOT", () => {
    const candidates = dotenvCandidates()
    expect(candidates[0]).toMatch(/\.env$/)
    expect(candidates.every((c) => !c.includes(process.env.FACTORY_REPO_ROOT ?? "\0"))).toBe(true)
  })
})

describe("each app's environment", () => {
  it("shares the token, gives the key to the workers only, and the URLs and state to the controller", () => {
    const config = fresh()
    const apps = appProcesses(
      config,
      { token: "t".repeat(64), openaiApiKey: KEY },
      {
        OPENAI_API_KEY: KEY,
        HOST: "0.0.0.0",
        PORT: "1",
        PATH: "/bin",
        FACTORY_MAX_ACTIVE_MS: "18000000",
      },
    )
    const byName = Object.fromEntries(apps.map((a) => [a.name, a]))
    for (const app of apps) {
      expect(app.env.FACTORY_WORKER_TOKEN).toBe("t".repeat(64))
      expect(app.env.HOST).toBeUndefined()
      expect(app.env.PORT).toBeUndefined()
      expect(app.env.PATH).toBe("/bin")
      expect(app.args).toEqual(
        expect.arrayContaining([
          "start",
          "--host",
          "127.0.0.1",
          "--port",
          String(config.ports[app.name]),
        ]),
      )
    }
    expect(byName.controller?.env.OPENAI_API_KEY).toBeUndefined()
    expect(byName.builder?.env.OPENAI_API_KEY).toBe(KEY)
    expect(byName.drafter?.env.OPENAI_API_KEY).toBe(KEY)
    expect(byName.controller?.env).toMatchObject({
      FACTORY_WORKER_URL: "http://127.0.0.1:47100",
      FACTORY_DRAFTER_URL: "http://127.0.0.1:47200",
      FACTORY_STATE_DIR: config.stateDir,
      FACTORY_MAX_ACTIVE_MS: "18000000",
    })
    expect(byName.builder?.cwd).toMatch(/software-factory\/server$/)
  })

  it("keeps every provider key and cloud or GitHub credential out of the controller's", () => {
    const secretsLike = {
      ANTHROPIC_API_KEY: "a",
      ANTHROPIC_BASE_URL: "b",
      SOME_VENDOR_API_KEY: "c",
      OPENAI_ORG_ID: "d",
      OPENAI_BASE_URL: "e",
      AWS_SECRET_ACCESS_KEY: "f",
      AWS_PROFILE: "g",
      GH_TOKEN: "h",
      GITHUB_TOKEN: "i",
    }
    const apps = appProcesses(
      fresh(),
      { token: "t".repeat(64), openaiApiKey: KEY },
      { PATH: "/bin", FACTORY_MAX_ACTIVE_MS: "18000000", ...secretsLike },
    )
    const byName = Object.fromEntries(apps.map((a) => [a.name, a]))
    for (const name of Object.keys(secretsLike))
      expect(byName.controller?.env[name], name).toBeUndefined()
    expect(byName.controller?.env.PATH).toBe("/bin")
    expect(byName.controller?.env.FACTORY_MAX_ACTIVE_MS).toBe("18000000")
    // A deny-list, by design (D7 as landed): the workers still inherit the operator's other
    // variables, but no GitHub token (neither worker calls GitHub).
    const { GH_TOKEN, GITHUB_TOKEN, ...notGithub } = secretsLike
    for (const name of ["builder", "drafter"]) {
      expect(byName[name]?.env, name).toMatchObject(notGithub)
      expect(byName[name]?.env.GH_TOKEN === undefined, name).toBe(true)
      expect(byName[name]?.env.GITHUB_TOKEN === undefined, name).toBe(true)
    }
  })
})

describe("up's own subprocesses", () => {
  it("never receive the key or the token", () => {
    const env = ownSubprocessEnv({
      PATH: "/bin",
      OPENAI_API_KEY: KEY,
      FACTORY_WORKER_TOKEN: "t".repeat(64),
    })
    expect(env).toEqual({ PATH: "/bin" })
  })

  it("git, ps and docker are each run with that environment", () => {
    const source = readFileSync(join(import.meta.dirname, "../src/lib/operator/up.ts"), "utf8")
    const calls = [
      ...source.matchAll(/\b(?:execFileSync|execFile|run|spawnSync|spawn)\(\s*"(git|ps|docker)"/g),
    ]
    expect(calls.map((c) => c[1]).sort()).toEqual(["docker", "docker", "git", "ps"])
    for (const call of calls) {
      // The whole call, to its matching parenthesis.
      let depth = 0
      let end = call.index
      for (; end < source.length; end++) {
        if (source[end] === "(") depth++
        else if (source[end] === ")" && --depth === 0) break
      }
      expect(source.slice(call.index, end), call[0]).toMatch(
        // `own`: realUpDeps' ownSubprocessEnv, given the config's secret variables.
        /env: (?:ownSubprocessEnv\(\)|gitEnv\b|own\b)/,
      )
    }
  })
})

describe("preflight", () => {
  it("reports every problem at once, before anything starts", async () => {
    const config = fresh()
    const printed: string[] = []
    const { problems, secrets } = await preflight(
      config,
      deps({
        env: { B4_PERMISSIONS_MODE: "interactive", FACTORY_STATE_DIR: "/elsewhere" },
        portFree: async (port) => port !== 47100,
        docker: { info: async () => undefined, imagePresent: async () => false },
        out: (line) => printed.push(line),
      }),
    )
    expect(secrets).toBeUndefined()
    expect(printed.join("\n")).not.toMatch(/[a-f0-9]{64}/)
    const text = problems.join("\n")
    expect(text).toContain("B4_PERMISSIONS_MODE is set")
    expect(text).toContain("FACTORY_STATE_DIR is /elsewhere")
    expect(text).toContain("OPENAI_API_KEY is not set")
    expect(text).toContain("builder.port 47100 is in use")
    expect(text).toContain(`docker pull node:24-slim@sha256:${"0".repeat(64)}`)
    expect(text).not.toContain(KEY)
  })

  it("refuses when Docker does not answer, without asking for the image", async () => {
    const config = fresh()
    let asked = false
    const { problems } = await preflight(
      config,
      deps({
        docker: {
          info: async () => {
            throw new Error("Cannot connect to the Docker daemon")
          },
          imagePresent: async () => {
            asked = true
            return true
          },
        },
      }),
    )
    expect(problems.join("\n")).toContain("Docker is not available (Cannot connect")
    expect(asked).toBe(false)
  })

  it("passes a clean start and hands back the secrets, printing neither", async () => {
    const printed: string[] = []
    const { problems, secrets } = await preflight(
      fresh(),
      deps({ out: (line) => printed.push(line) }),
    )
    expect(problems).toEqual([])
    expect(secrets?.openaiApiKey).toBe(KEY)
    expect(secrets?.token).toMatch(/^[a-f0-9]{64}$/)
    const text = printed.join("\n")
    expect(text).toContain("OPENAI_API_KEY: from the environment")
    expect(text).not.toContain(KEY)
    expect(text).not.toContain(secrets?.token ?? "\0")
    expect(text).not.toMatch(/[a-f0-9]{64}/)
  })

  it("never prints an operator's own token or a key read from a .env", async () => {
    const config = fresh()
    const dotenv = join(dir as string, ".env")
    writeFileSync(dotenv, `OPENAI_API_KEY=${KEY}\n`)
    const token = "operator-token-0123456789abcdef-0123"
    const printed: string[] = []
    const { secrets } = await preflight(
      config,
      deps({
        env: { FACTORY_WORKER_TOKEN: token },
        dotenvPaths: [dotenv],
        out: (line) => printed.push(line),
      }),
    )
    expect(secrets).toEqual({ token, openaiApiKey: KEY })
    const text = printed.join("\n")
    expect(text).toContain(`OPENAI_API_KEY: from ${dotenv}`)
    expect(text).not.toContain(KEY)
    expect(text).not.toContain(token)
  })

  // root reads a mode-000 file anyway, so the refusal cannot be provoked there.
  it.skipIf(process.getuid?.() === 0)(
    "reports an unreadable .env as a problem, naming the file and never a value",
    async () => {
      const config = fresh()
      const dotenv = join(dir as string, ".env")
      writeFileSync(dotenv, `OPENAI_API_KEY=${KEY}\n`)
      chmodSync(dotenv, 0o000)
      const printed: string[] = []
      const { problems, secrets } = await preflight(
        config,
        deps({ env: {}, dotenvPaths: [dotenv], out: (line) => printed.push(line) }),
      )
      expect(secrets).toBeUndefined()
      expect(problems.join("\n")).toContain(`could not read ${dotenv}`)
      expect([...problems, ...printed].join("\n")).not.toContain(KEY)
    },
  )
})

describe("the locks", () => {
  const settings = { approvalTtlMs: 86_400_000, maxActiveMs: 18_000_000 }
  const stale = (config: ReturnType<typeof fresh>, children: Record<string, unknown>) =>
    JSON.stringify({
      up: { pid: 2 ** 22 + 1, command: "cli.ts up", startedAt: "x" },
      ports: config.ports,
      controller: settings,
      children,
    })

  it("admits one up per state directory and per checkout, and records the controller's settings", () => {
    const config = fresh()
    const checkout = join(dir as string, ".up.lock")
    const first = acquireLock(config, settings, checkout)
    if ("refused" in first) throw new Error(first.refused)
    // A second up on the same state, or in the same checkout with another state, refuses.
    expect(acquireLock(config, settings, join(dir as string, "other.lock"))).toMatchObject({
      refused: expect.stringContaining("already running"),
    })
    const elsewhere = parseFactoryConfig(
      {
        state: join(dir as string, "state2"),
        controller: { port: 47301 },
        builder: { port: 47101 },
        drafter: { port: 47201 },
      },
      join(dir as string, "factory.config.ts"),
    )
    expect(acquireLock(elsewhere, settings, checkout)).toMatchObject({
      refused: expect.stringContaining("already running"),
    })
    // The refused second attempt released the state lock it had taken.
    expect(existsSync(join(elsewhere.stateDir, "up.lock"))).toBe(false)
    const lock = join(config.stateDir, "up.lock")
    const recorded = JSON.parse(readFileSync(lock, "utf8"))
    expect(recorded.controller).toEqual(settings)
    expect(recorded.up.pid).toBe(process.pid)
    expect(readFileSync(lock, "utf8")).not.toMatch(/[a-f0-9]{64}/)
    first.release()
    expect(existsSync(lock)).toBe(false)
    expect(existsSync(checkout)).toBe(false)
  })

  it("takes over a stale lock by rename, and treats a reused pid as not holding it", () => {
    const config = fresh()
    const checkout = join(dir as string, ".up.lock")
    const lock = join(config.stateDir, "up.lock")
    const first = acquireLock(config, settings, checkout)
    if ("refused" in first) throw new Error(first.refused)
    first.release()
    // Dead pid.
    writeFileSync(lock, stale(config, {}))
    const second = acquireLock(config, settings, checkout)
    if ("refused" in second) throw new Error(second.refused)
    second.release()
    // A live pid (this process) whose command line is not the recorded one: reused, not held.
    writeFileSync(
      lock,
      JSON.stringify({
        ...JSON.parse(stale(config, {})),
        up: { pid: process.pid, command: "no such command line", startedAt: "x" },
      }),
    )
    const third = acquireLock(config, settings, checkout)
    if ("refused" in third) throw new Error(third.refused)
    third.release()
    expect(readdirSync(config.stateDir).filter((n) => n.includes("stale"))).toEqual([])
  })

  it("refuses a stale lock whose children still run as recorded, naming them and never killing them", () => {
    const config = fresh()
    const checkout = join(dir as string, ".up.lock")
    const lock = join(config.stateDir, "up.lock")
    const probe = acquireLock(config, settings, checkout) // creates the directory
    if (!("refused" in probe)) probe.release()
    const me = commandOf(process.pid) ?? ""
    writeFileSync(lock, stale(config, { builder: { pid: process.pid, command: me.slice(0, 40) } }))
    const refused = acquireLock(config, settings, checkout)
    expect(refused).toMatchObject({
      refused: expect.stringContaining(`builder pid ${process.pid}`),
    })
    expect(refused).toMatchObject({
      refused: expect.stringContaining(`ps -ww -p ${process.pid} -o command=`),
    })
    expect(process.kill(process.pid, 0)).toBe(true)
  })

  it("refuses a lock file of the wrong shape instead of throwing, and leaves it in place", () => {
    const config = fresh()
    const checkout = join(dir as string, ".up.lock")
    const lock = join(config.stateDir, "up.lock")
    const probe = acquireLock(config, settings, checkout)
    if (!("refused" in probe)) probe.release()
    for (const text of ["", "{}", '{"up":{"pid":"x"}}', "[]", "null", "not json"]) {
      writeFileSync(lock, text)
      expect(acquireLock(config, settings, checkout)).toMatchObject({
        refused: expect.stringContaining("is not a lock up wrote"),
      })
      expect(readFileSync(lock, "utf8")).toBe(text)
    }
    expect(existsSync(checkout)).toBe(false)
  })

  it("serializes takeovers: a live takeover mutex holds the stale lock where it is", () => {
    const config = fresh()
    const checkout = join(dir as string, ".up.lock")
    const lock = join(config.stateDir, "up.lock")
    const probe = acquireLock(config, settings, checkout)
    if (!("refused" in probe)) probe.release()
    writeFileSync(lock, stale(config, {}))
    const me = commandOf(process.pid) ?? ""
    const mutex = `${lock}.takeover`
    const held = JSON.stringify({ pid: process.pid, command: me.slice(0, 40), startedAt: "x" })
    writeFileSync(mutex, held)
    expect(acquireLock(config, settings, checkout)).toMatchObject({
      refused: expect.stringContaining("another up is taking it over"),
    })
    // Neither the stale lock nor the other up's mutex was touched.
    expect(readFileSync(lock, "utf8")).toBe(stale(config, {}))
    expect(readFileSync(mutex, "utf8")).toBe(held)
    expect(existsSync(checkout)).toBe(false)
  })

  it("takes over a takeover mutex a crashed up left behind, then the stale lock", () => {
    const config = fresh()
    const checkout = join(dir as string, ".up.lock")
    const lock = join(config.stateDir, "up.lock")
    const probe = acquireLock(config, settings, checkout)
    if (!("refused" in probe)) probe.release()
    writeFileSync(lock, stale(config, {}))
    writeFileSync(
      `${lock}.takeover`,
      JSON.stringify({ pid: 2 ** 22 + 3, command: "cli.ts up", startedAt: "x" }),
    )
    const taken = acquireLock(config, settings, checkout)
    if ("refused" in taken) throw new Error(taken.refused)
    expect(JSON.parse(readFileSync(lock, "utf8")).up.pid).toBe(process.pid)
    // No mutex, temp or aside file is left behind.
    expect(readdirSync(config.stateDir)).toEqual(["up.lock"])
    taken.release()
  })

  it("refuses a takeover mutex of the wrong shape, leaving it and the lock in place", () => {
    const config = fresh()
    const checkout = join(dir as string, ".up.lock")
    const lock = join(config.stateDir, "up.lock")
    const probe = acquireLock(config, settings, checkout)
    if (!("refused" in probe)) probe.release()
    writeFileSync(lock, stale(config, {}))
    writeFileSync(`${lock}.takeover`, "garbage")
    expect(acquireLock(config, settings, checkout)).toMatchObject({
      refused: expect.stringContaining(`${lock}.takeover is not a lock up wrote`),
    })
    expect(readFileSync(`${lock}.takeover`, "utf8")).toBe("garbage")
    expect(readFileSync(lock, "utf8")).toBe(stale(config, {}))
  })

  it("never overwrites a lock that appears while it creates its own", () => {
    const config = fresh()
    const checkout = join(dir as string, ".up.lock")
    const first = acquireLock(config, settings, checkout)
    if ("refused" in first) throw new Error(first.refused)
    // No temporary file is left beside a lock it created.
    expect(readdirSync(config.stateDir)).toEqual(["up.lock"])
    expect(readdirSync(dir as string).filter((n) => n.startsWith(".up.lock"))).toEqual([".up.lock"])
    first.release()
  })

  it("releases the state lock when the checkout lock fails for another reason", () => {
    const config = fresh()
    const checkout = join(dir as string, "no-such-dir", ".up.lock")
    expect(() => acquireLock(config, settings, checkout)).toThrow(/ENOENT/)
    expect(existsSync(join(config.stateDir, "up.lock"))).toBe(false)
    expect(readdirSync(config.stateDir)).toEqual([])
  })

  it("releases the checkout lock even when removing the state lock fails", () => {
    const config = fresh()
    const checkout = join(dir as string, ".up.lock")
    const lock = acquireLock(config, settings, checkout)
    if ("refused" in lock) throw new Error(lock.refused)
    // A directory where the state lock was: rmSync without recursive refuses it.
    const state = join(config.stateDir, "up.lock")
    rmSync(state)
    mkdirSync(state)
    expect(() => lock.release()).toThrow()
    expect(existsSync(checkout)).toBe(false)
  })

  it("rewrites the lock whole when it records the children", () => {
    const config = fresh()
    const checkout = join(dir as string, ".up.lock")
    const lock = acquireLock(config, settings, checkout)
    if ("refused" in lock) throw new Error(lock.refused)
    lock.recordChildren({ builder: { pid: 12345, command: "b4.js start --port 47100" } })
    for (const path of [join(config.stateDir, "up.lock"), checkout]) {
      expect(JSON.parse(readFileSync(path, "utf8")).children).toEqual({
        builder: { pid: 12345, command: "b4.js start --port 47100" },
      })
    }
    expect(readdirSync(config.stateDir)).toEqual(["up.lock"])
    lock.release()
  })
})

function row(id: string, state: WorkOrderRow["state"]): WorkOrderRow {
  const at = "2026-09-29T00:00:00.000Z"
  return {
    id,
    revision: 0,
    state,
    taskId: "cli-flags",
    workerRoute: "/fix#agent",
    workerThreadId: null,
    interruptId: null,
    candidateDigest: null,
    bundleDigest: null,
    blockedReason: null,
    failureReason: null,
    candidateAttempts: 0,
    maxCandidateAttempts: 1,
    maxActiveMs: 60_000,
    activeMs: 0,
    activeStartedAt: null,
    awaitingSince: null,
    origin: { kind: "catalog" },
    pin: null,
    targetId: null,
    taskDigest: null,
    intakeAttempts: 0,
    maxIntakeAttempts: 2,
    delivery: { kind: "local" },
    createdAt: at,
    updatedAt: at,
  }
}

describe("up's stdout", () => {
  it("survives a closed pipe (EPIPE): it stops writing there and never throws", async () => {
    let writes = 0
    const stream = new Writable({
      write(_chunk, _encoding, callback) {
        writes++
        callback(Object.assign(new Error("write EPIPE"), { code: "EPIPE" }))
      },
    })
    const out = lineWriter(stream)
    out("first")
    await new Promise((r) => setImmediate(r))
    out("second")
    out("third")
    await new Promise((r) => setImmediate(r))
    expect(writes).toBe(1)
  })

  it("writes each line while the pipe is open", () => {
    const chunks: string[] = []
    const out = lineWriter(
      new Writable({
        write(chunk, _encoding, callback) {
          chunks.push(String(chunk))
          callback()
        },
      }),
    )
    out("a")
    out("b")
    expect(chunks).toEqual(["a\n", "b\n"])
  })
})

describe("a child's output streams", () => {
  it("a read error on a pipe is reported, never thrown (it would crash up and orphan the children)", async () => {
    const stream = new PassThrough()
    const lines: string[] = []
    const errors: string[] = []
    followLines(
      stream,
      (line) => lines.push(line),
      (error) => errors.push(error.message),
    )
    stream.write("one\ntwo\n")
    await new Promise((r) => setImmediate(r))
    stream.destroy(Object.assign(new Error("read EIO"), { code: "EIO" }))
    await new Promise((r) => setTimeout(r, 50))
    expect(lines).toEqual(["one", "two"])
    expect(errors[0]).toContain("read EIO")
  })
})

describe("up's signals", () => {
  it("SIGINT or SIGTERM stops; only a second one more than a second later kills", () => {
    for (const first of ["SIGINT", "SIGTERM"] as const) {
      const source = new EventEmitter()
      let now = 1_000
      const said: string[] = []
      const { stop, force } = stopOnSignals(
        source,
        (line) => said.push(line),
        () => now,
      )
      expect(stop.aborted).toBe(false)
      source.emit(first)
      expect(stop.aborted).toBe(true)
      expect(force.aborted).toBe(false)
      // One Ctrl-C relayed through the two pnpm layers (a SIGINT, a SIGTERM) arrives within the second.
      now += 400
      source.emit("SIGINT")
      expect(force.aborted).toBe(false)
      now += 1_000
      source.emit("SIGTERM")
      expect(force.aborted).toBe(true)
      expect(said.join("\n")).toContain(`${first}: stopping`)
    }
  })

  it("ignores SIGHUP, with a listener so node's default never exits, and says how to stop it", () => {
    const source = new EventEmitter()
    let now = 1_000
    const said: string[] = []
    const { stop, force } = stopOnSignals(
      source,
      (line) => said.push(line),
      () => now,
    )
    // Registered: a process with a SIGHUP listener is not ended by one.
    expect(source.listenerCount("SIGHUP")).toBe(1)
    source.emit("SIGHUP")
    now += 2_000
    source.emit("SIGHUP")
    expect(stop.aborted).toBe(false)
    expect(force.aborted).toBe(false)
    expect(said[0]).toContain("SIGHUP: ignored")
    expect(said[0]).toContain("pnpm factory down")
    expect(said[0]).toContain(`kill -TERM ${process.pid}`)
    // A hang-up never counts as the first of the two signals that kill.
    source.emit("SIGTERM")
    expect(stop.aborted).toBe(true)
    now += 400
    source.emit("SIGHUP")
    now += 2_000
    source.emit("SIGHUP")
    expect(force.aborted).toBe(false)
  })
})

describe("factory down", () => {
  const settings = { approvalTtlMs: 900_000, maxActiveMs: 3_600_000 }
  /** Stands in for the host: records the signal, and up exits `afterPolls` polls after it. */
  const host = (afterPolls = 2, timeoutMs = 5_000) => {
    const sent: [number, string][] = []
    let polls = 0
    const deps: DownDeps = {
      kill: (pid, signal) => {
        sent.push([pid, signal])
      },
      alive: () => sent.length === 0 || polls++ < afterPolls,
      sleep: async () => undefined,
      timeoutMs,
    }
    return { sent, deps }
  }

  it("sends one SIGTERM to the up its lock names, and waits for it to exit", async () => {
    const config = fresh()
    const lock = acquireLock(config, settings, join(dir as string, ".up.lock"))
    if ("refused" in lock) throw new Error(lock.refused)
    try {
      const { sent, deps: downDeps } = host()
      const outcome = await down(config.stateDir, downDeps)
      // The lock up wrote records its pid: here, this process's.
      expect(sent).toEqual([[process.pid, "SIGTERM"]])
      expect(outcome).toMatchObject({ ok: true, pid: process.pid })
      expect(outcome.message).toContain(join(config.stateDir, "logs", "up.log"))
    } finally {
      lock.release()
    }
  })

  it("reports a stop that outlasts its wait, and kills nothing", async () => {
    const config = fresh()
    const lock = acquireLock(config, settings, join(dir as string, ".up.lock"))
    if ("refused" in lock) throw new Error(lock.refused)
    try {
      const { sent, deps: downDeps } = host(Number.POSITIVE_INFINITY, 0)
      const outcome = await down(config.stateDir, downDeps)
      expect(sent).toEqual([[process.pid, "SIGTERM"]])
      expect(outcome).toMatchObject({ ok: false, pid: process.pid })
      expect(outcome.message).toContain("still stopping")
    } finally {
      lock.release()
    }
  })

  it("signals nothing without a lock, for a lock up did not write, or for a stale one", async () => {
    const config = fresh()
    const { sent, deps: downDeps } = host()
    expect(await down(config.stateDir, downDeps)).toMatchObject({
      ok: false,
      message: expect.stringContaining("No factory up is running"),
    })
    mkdirSync(config.stateDir, { recursive: true })
    const path = join(config.stateDir, "up.lock")
    writeFileSync(path, "{}")
    expect((await down(config.stateDir, downDeps)).message).toContain("not a lock up wrote")
    // A dead pid, and a live one (this process) showing another command: neither is up.
    for (const holder of [
      { pid: 2 ** 22 + 1, command: "cli.ts up" },
      { pid: process.pid, command: "no such command line" },
    ]) {
      writeFileSync(
        path,
        JSON.stringify({
          up: { ...holder, startedAt: "x" },
          ports: config.ports,
          controller: settings,
          children: {},
        }),
      )
      expect(await down(config.stateDir, downDeps)).toMatchObject({
        ok: false,
        pid: holder.pid,
        message: expect.stringContaining("no longer running"),
      })
    }
    expect(sent).toEqual([])
  })
})

const FAKE_APP = join(import.meta.dirname, "fixtures/fake-factory-app.mjs")
const reports = (path: string) =>
  existsSync(path)
    ? readFileSync(path, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : []
/** Three stand-in apps on ports free for this test alone, and what they report. */
async function fakeUp(
  extraEnv: Record<string, string> = {},
  patch: Partial<UpDeps> = {},
  existing?: ReturnType<typeof fresh>,
) {
  const config = existing ?? fresh(await freePorts())
  const report = join(dir as string, "report.jsonl")
  const lines: string[] = []
  const stop = new AbortController()
  const force = new AbortController()
  const done = up(
    config,
    deps({
      env: {
        PATH: process.env.PATH ?? "",
        OPENAI_API_KEY: KEY,
        FAKE_APP_REPORT: report,
        ...extraEnv,
      },
      launch: (name, _cwd, port) => ({
        command: "/usr/bin/env",
        args: [
          `FAKE_APP_NAME=${name}`,
          process.execPath,
          FAKE_APP,
          "--host",
          "127.0.0.1",
          "--port",
          String(port),
        ],
      }),
      out: (line) => lines.push(line),
      ...patch,
    }),
    stop.signal,
    force.signal,
  )
  return { config, report, lines, stop, force, done }
}
const until = async (check: () => boolean, ms = 10_000) => {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out")
    await new Promise((r) => setTimeout(r, 25))
  }
}
const gone = (pid: number) => {
  try {
    process.kill(pid, 0)
    return false
  } catch {
    return true
  }
}
/** Every stand-in a test started is gone, whatever the test asserted (Trap 10: by pid only). */
const startedPids: number[] = []
afterEach(() => {
  for (const pid of startedPids.splice(0))
    if (!gone(pid))
      try {
        process.kill(-pid, "SIGKILL")
      } catch {
        // Already gone.
      }
})
const pidsOf = (report: string) => {
  const pids = reports(report)
    .filter((r) => r.pid)
    .map((r) => r.pid as number)
  startedPids.push(...pids.filter((p) => !startedPids.includes(p)))
  return pids
}

describe("up", () => {
  it("starts all three, reconciles once when all are ready, and stops them all", async () => {
    const { config, report, lines, stop, done } = await fakeUp()
    await until(() => lines.some((l) => l.includes("│ ready:")))
    const started = reports(report).filter((r) => r.pid)
    pidsOf(report)
    expect(started.map((r) => r.name).sort()).toEqual(["builder", "controller", "drafter"])
    expect(new Set(started.map((r) => r.token)).size).toBe(1)
    const byName = Object.fromEntries(started.map((r) => [r.name, r]))
    expect(byName.controller).toMatchObject({
      hasOpenaiKey: false,
      workerUrl: config.urls.builder,
      drafterUrl: config.urls.drafter,
      stateDir: config.stateDir,
      host: "127.0.0.1",
    })
    expect(byName.builder?.hasOpenaiKey).toBe(true)
    expect(byName.drafter?.hasOpenaiKey).toBe(true)
    expect(reports(report).filter((r) => r.reconciled)).toHaveLength(1)
    // Each child's output is prefixed and teed.
    expect(lines).toContain(`builder    │ builder listening on 127.0.0.1:${config.ports.builder}`)
    expect(readFileSync(join(config.stateDir, "logs", "drafter.log"), "utf8")).toContain(
      "drafter listening",
    )
    // The lock records each child, and never a secret.
    const lock = JSON.parse(readFileSync(join(config.stateDir, "up.lock"), "utf8"))
    expect(Object.keys(lock.children).sort()).toEqual(["builder", "controller", "drafter"])
    expect(lock.children.builder.pid).toBe(byName.builder?.pid)
    // Detached: each stand-in leads its own process group, out of a terminal's reach (D11).
    for (const r of started) expect(process.kill(-r.pid, 0)).toBe(true)
    stop.abort()
    expect(await done).toBe(0)
    for (const r of started) expect(gone(r.pid)).toBe(true)
    // Each got one SIGTERM from up and exited with code 0; the controller stopped first.
    for (const name of ["controller", "builder", "drafter"])
      expect(lines).toContain(`${UP} ${name} exited with code 0`)
    expect(lines.indexOf(`${UP} controller exited with code 0`)).toBeLessThan(
      Math.min(
        lines.indexOf(`${UP} builder exited with code 0`),
        lines.indexOf(`${UP} drafter exited with code 0`),
      ),
    )
    expect(lines.join("\n")).toContain("No work order is in flight.")
    expect(lines).toContain(`${UP} stopped (clean)`)
    expect(existsSync(join(config.stateDir, "up.lock"))).toBe(false)
    expect(existsSync(join(dir as string, ".up.lock"))).toBe(false)
    // up's own lines are kept in its own log too, for a stdout that closed.
    expect(readFileSync(join(config.stateDir, "logs", "up.log"), "utf8")).toContain(
      "stopped (clean)",
    )
    // No secret in anything up printed or logged.
    const printed = [
      ...lines,
      ...["controller", "builder", "drafter", "up"].map((name) =>
        readFileSync(join(config.stateDir, "logs", `${name}.log`), "utf8"),
      ),
    ].join("\n")
    expect(printed).not.toContain(KEY)
    expect(printed).not.toMatch(/[a-f0-9]{64}/)
  }, 30_000)

  it("names the work orders in flight when it stops", async () => {
    const { config, lines, stop, done, report } = await fakeUp()
    const registry = openRegistry(join(config.stateDir, "registry.sqlite"))
    const store = createWorkOrderStore(registry.db)
    store.insert(row("wo-running", "running"))
    store.insert(row("wo-waiting", "awaiting_approval"))
    registry.close()
    await until(() => lines.some((l) => l.includes("│ ready:")))
    pidsOf(report)
    stop.abort()
    expect(await done).toBe(0)
    const stopping = lines.find((l) => l.includes("stopping: the controller, then the workers"))
    expect(stopping).toContain("wo-running (running)")
    expect(stopping).not.toContain("wo-waiting")
  }, 30_000)

  it("stops the rest and exits 1 when a child exits before it is ready", async () => {
    const { report, lines, done } = await fakeUp({ FAKE_APP_EXIT_EARLY: "drafter" })
    expect(await done).toBe(1)
    // It printed nothing: no dangling "before it was ready:" with an empty tail under it.
    expect(lines).toContain(`${UP} drafter exited with code 7 before it was ready`)
    for (const pid of pidsOf(report)) expect(gone(pid)).toBe(true)
    expect(lines).toContain(`${UP} stopped (with errors)`)
  }, 30_000)

  it("stops the rest and exits 1 when a child exits on its own after ready", async () => {
    const { report, lines, done } = await fakeUp({ FAKE_APP_EXIT_AFTER_READY: "builder" })
    expect(await done).toBe(1)
    expect(lines.join("\n")).toContain("builder exited with code 9; stopping the others")
    for (const pid of pidsOf(report)) expect(gone(pid)).toBe(true)
    expect(lines).toContain(`${UP} controller exited with code 0`)
    expect(lines).toContain(`${UP} stopped (with errors)`)
  }, 30_000)

  it("kills a child that ignores SIGTERM after the grace, and does not call that clean", async () => {
    const { report, lines, stop, done } = await fakeUp({ FAKE_APP_IGNORE_TERM: "builder" })
    await until(() => lines.some((l) => l.includes("│ ready:")))
    pidsOf(report)
    stop.abort()
    expect(await done).toBe(1)
    expect(lines.join("\n")).toContain("builder did not stop within 2 s: SIGKILL")
    expect(lines).toContain(`${UP} builder exited by signal SIGKILL`)
    expect(lines).toContain(`${UP} stopped (with errors)`)
    for (const pid of pidsOf(report)) expect(gone(pid)).toBe(true)
  }, 30_000)

  it("a second signal cuts the grace short and kills at once", async () => {
    const { report, lines, stop, force, done } = await fakeUp(
      { FAKE_APP_IGNORE_TERM: "controller" },
      { stopTimeoutMs: 20_000 },
    )
    await until(() => lines.some((l) => l.includes("│ ready:")))
    pidsOf(report)
    const asked = Date.now()
    stop.abort()
    await until(() => lines.some((l) => l.includes("controller ignores SIGTERM")))
    force.abort()
    expect(await done).toBe(1)
    expect(Date.now() - asked).toBeLessThan(10_000)
    expect(lines).toContain(`${UP} controller exited by signal SIGKILL`)
    for (const pid of pidsOf(report)) expect(gone(pid)).toBe(true)
  }, 30_000)

  it("starts nothing when the preflight refuses", async () => {
    const { report, lines, done } = await fakeUp({}, { portFree: async () => false })
    expect(await done).toBe(1)
    expect(reports(report)).toEqual([])
    expect(lines.join("\n")).toContain("refused:")
  }, 30_000)

  it("starts nothing when another up holds the lock", async () => {
    const { config, report, lines, stop, done } = await fakeUp()
    // (The first fakeUp's own lock is what the second meets.)
    await until(() => lines.some((l) => l.includes("│ ready:")))
    pidsOf(report)
    const second: string[] = []
    const code = await up(
      config,
      deps({ out: (line) => second.push(line) }),
      new AbortController().signal,
      new AbortController().signal,
    )
    expect(code).toBe(1)
    expect(second.join("\n")).toContain("factory up is already running")
    expect(reports(report).filter((r) => r.pid)).toHaveLength(3)
    stop.abort()
    expect(await done).toBe(0)
  }, 30_000)

  it("stops everything when the controller's reconcile fails", async () => {
    const { report, lines, done } = await fakeUp(
      {},
      {
        fetch: (async (input: string | URL | Request, init?: RequestInit) =>
          String(input).includes("/runs/wait")
            ? new Response('{"code":"execution_error","message":"Invalid factory configuration"}', {
                status: 500,
              })
            : fetch(input, init)) as typeof fetch,
      },
    )
    expect(await done).toBe(1)
    expect(lines.join("\n")).toContain("reconcile failed: Invalid factory configuration")
    for (const pid of pidsOf(report)) expect(gone(pid)).toBe(true)
  }, 30_000)

  it("abandons a reconcile that never answers when asked to stop (review I4)", async () => {
    const { report, lines, stop, done } = await fakeUp(
      {},
      {
        fetch: (async (input: string | URL | Request, init?: RequestInit) =>
          String(input).includes("/runs/wait")
            ? new Promise<Response>((_, reject) =>
                init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
              )
            : fetch(input, init)) as typeof fetch,
      },
    )
    await until(() => reports(report).filter((r) => r.pid).length === 3)
    pidsOf(report)
    await new Promise((r) => setTimeout(r, 500))
    const asked = Date.now()
    stop.abort()
    expect(await done).toBe(0)
    expect(Date.now() - asked).toBeLessThan(10_000)
    expect(lines.join("\n")).not.toContain("│ ready:")
    for (const pid of pidsOf(report)) expect(gone(pid)).toBe(true)
  }, 30_000)
  it("releases both locks when an app cannot be spawned at all, so the next up starts (review I1)", async () => {
    const config = fresh(await freePorts())
    const lines: string[] = []
    const code = await up(
      config,
      deps({
        launch: () => ({ command: join(dir as string, "no-such-command"), args: ["start"] }),
        out: (line) => lines.push(line),
      }),
      new AbortController().signal,
      new AbortController().signal,
    )
    expect(code).toBe(1)
    expect(lines.join("\n")).toContain("could not start")
    expect(existsSync(join(config.stateDir, "up.lock"))).toBe(false)
    expect(existsSync(join(dir as string, ".up.lock"))).toBe(false)
    // The next up on the same state and checkout starts, readies and stops.
    const next = await fakeUp({}, {}, config)
    await until(() => next.lines.some((l) => l.includes("│ ready:")))
    pidsOf(next.report)
    next.stop.abort()
    expect(await next.done).toBe(0)
  }, 30_000)

  it("names a previous up's orphans before any port they hold (review I2)", async () => {
    const config = fresh(await freePorts())
    mkdirSync(config.stateDir, { recursive: true })
    const me = commandOf(process.pid) ?? ""
    writeFileSync(
      join(config.stateDir, "up.lock"),
      JSON.stringify({
        up: { pid: 2 ** 22 + 1, command: "cli.ts up", startedAt: "x" },
        ports: config.ports,
        controller: { approvalTtlMs: 1, maxActiveMs: 1 },
        children: { builder: { pid: process.pid, command: me.slice(0, 40) } },
      }),
    )
    const lines: string[] = []
    const code = await up(
      config,
      deps({ portFree: async () => false, out: (line) => lines.push(line) }),
      new AbortController().signal,
      new AbortController().signal,
    )
    expect(code).toBe(1)
    const text = lines.join("\n")
    expect(text).toContain(`builder pid ${process.pid}`)
    expect(text).toContain(`ps -ww -p ${process.pid} -o command=`)
    // Not "choose another port": a second set of apps would share the app roots' stores.
    expect(text).not.toContain("is in use")
    expect(process.kill(process.pid, 0)).toBe(true)
  }, 30_000)

  it("redacts the token and the key from every line it copies, and keeps its logs private (review I3)", async () => {
    const token = "operator-token-0123456789abcdef-0123-redact"
    const { config, report, lines, stop, done } = await fakeUp({
      FACTORY_WORKER_TOKEN: token,
      FAKE_APP_PRINT_SECRETS: "builder",
      FAKE_APP_ECHO: "FACTORY_WORKER_TOKEN,OPENAI_API_KEY",
    })
    await until(() => lines.some((l) => l.includes("│ ready:")))
    pidsOf(report)
    stop.abort()
    expect(await done).toBe(0)
    const logs = join(config.stateDir, "logs")
    const printed = [
      ...lines,
      ...readdirSync(logs).map((name) => readFileSync(join(logs, name), "utf8")),
    ].join("\n")
    expect(printed).toContain(
      "echo FACTORY_WORKER_TOKEN=[FACTORY_WORKER_TOKEN] OPENAI_API_KEY=[OPENAI_API_KEY]",
    )
    expect(printed).toContain(
      "stderr echo FACTORY_WORKER_TOKEN=[FACTORY_WORKER_TOKEN] OPENAI_API_KEY=[OPENAI_API_KEY]",
    )
    expect(printed).not.toContain(KEY)
    expect(printed).not.toContain(token)
    expect(statSync(logs).mode & 0o777).toBe(0o700)
  }, 30_000)

  it("SIGKILLs what a child left in its process group, and does not call that clean (review I4)", async () => {
    const { report, lines, stop, done } = await fakeUp({ FAKE_APP_SLEEPER: "drafter" })
    await until(() => lines.some((l) => l.includes("│ ready:")))
    pidsOf(report)
    const sleeper = reports(report).find((r) => r.sleeper)?.sleeper as number
    expect(sleeper).toBeGreaterThan(0)
    try {
      stop.abort()
      expect(await done).toBe(1)
      expect(lines).toContain(`${UP} drafter exited with code 0`)
      expect(lines.join("\n")).toMatch(/drafter left processes in its group \(pgid \d+\): SIGKILL/)
      expect(lines).toContain(`${UP} stopped (with errors)`)
      await until(() => gone(sleeper), 5_000)
    } finally {
      if (!gone(sleeper)) process.kill(sleeper, "SIGKILL")
    }
  }, 30_000)

  it("sends the workers SIGTERM only after the controller has exited", async () => {
    // A slow exit that must still be a clean one: headroom over the 2 s default, so a loaded
    // machine does not turn it into a SIGKILL and exit 1.
    const { report, lines, stop, done } = await fakeUp(
      { FAKE_APP_SLOW_EXIT: "controller" },
      { stopTimeoutMs: 10_000 },
    )
    await until(() => lines.some((l) => l.includes("│ ready:")))
    pidsOf(report)
    stop.abort()
    expect(await done).toBe(0)
    const all = reports(report)
    const controllerExit = all.find((r) => r.name === "controller" && r.exitingAt)?.exitingAt
    expect(controllerExit).toBeGreaterThan(0)
    for (const name of ["builder", "drafter"]) {
      const term = all.find((r) => r.name === name && r.sigtermAt)?.sigtermAt
      expect(term, name).toBeGreaterThanOrEqual(controllerExit)
    }
  }, 30_000)

  it("stops everything and exits 1 when an app is never ready within the bound", async () => {
    const { config, report, lines, done } = await fakeUp(
      { FAKE_APP_NEVER_READY: "drafter" },
      { readyTimeoutMs: 1_500 },
    )
    expect(await done).toBe(1)
    expect(lines.join("\n")).toContain("drafter was not ready within 1.5 s")
    for (const pid of pidsOf(report)) expect(gone(pid)).toBe(true)
    expect(reports(report).filter((r) => r.reconciled)).toEqual([])
    expect(existsSync(join(config.stateDir, "up.lock"))).toBe(false)
  }, 30_000)

  it("releases both locks and starts nothing when it cannot create its log directory", async () => {
    const config = fresh(await freePorts())
    mkdirSync(config.stateDir, { recursive: true })
    writeFileSync(join(config.stateDir, "logs"), "a file where the directory goes")
    const { report, lines, done } = await fakeUp({}, {}, config)
    expect(await done).toBe(1)
    expect(lines.join("\n")).toContain("refused: cannot create")
    expect(reports(report)).toEqual([])
    expect(existsSync(join(config.stateDir, "up.lock"))).toBe(false)
    expect(existsSync(join(dir as string, ".up.lock"))).toBe(false)
  }, 30_000)
})
