import { afterEach, describe, expect, it, vi } from "vitest"
import { createExecutionHost } from "../src/lib/runtime/executor.ts"
import { type FailedRun, formatRunFailure } from "../src/lib/runtime/run-failure-log.ts"
import { body, fixture } from "./fixtures/protocol-admission.ts"

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const RUN: FailedRun = { threadId: "t1", runId: "r1", route: "/chat#agent" }
const PREFIX = "B4.run run failed — thread=t1 run=r1 route=/chat#agent error="
const format = (error: unknown) => formatRunFailure(RUN, error) ?? ""
const masked = (message: string) => format(new Error(message))

const throwingGetter = (key: string) =>
  Object.defineProperty(new Error("fine"), key, {
    get() {
      throw new Error(`no ${key}`)
    },
  })
function revoked(): unknown {
  const { proxy, revoke } = Proxy.revocable(new Error("gone"), {})
  revoke()
  return proxy
}
const hostileProxy = () =>
  new Proxy(new Error("x"), {
    get() {
      throw new Error("no get")
    },
    getPrototypeOf() {
      throw new Error("no prototype")
    },
  })
const unprintableName = () =>
  Object.assign(new Error("fine"), {
    name: {
      toString() {
        throw new Error("no name")
      },
    },
  })
const noConstructor = () =>
  Object.defineProperty(new Error("fine"), "constructor", { value: undefined })

describe("an error that cannot be read", () => {
  it.each([
    ["message getter", () => throwingGetter("message")],
    ["name getter", () => throwingGetter("name")],
    ["status getter", () => throwingGetter("status")],
    ["cause getter", () => throwingGetter("cause")],
    ["unprintable name", unprintableName],
    ["missing constructor", noConstructor],
    ["null prototype", () => Object.create(null)],
    ["symbol", () => Symbol("s")],
    ["undefined", () => undefined],
    ["null", () => null],
  ])("still gets a line: %s", (_name, make) => {
    const line = format(make())
    expect(line.startsWith(PREFIX)).toBe(true)
    expect(line).not.toContain("error=unprintable")
  })

  it.each([
    ["revoked Proxy", revoked],
    ["throwing Proxy", hostileProxy],
  ])("falls back to the identity: %s", (_name, make) => {
    expect(format(make())).toBe(`${PREFIX}unprintable`)
  })

  it("does not reach the executor's failures", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    const f = await fixture()
    const accepted = await f.admit(body({ on_completion: "keep" }))
    const host = createExecutionHost({
      storage: f.storage,
      invoke: async () => {
        throw throwingGetter("message")
      },
    })
    try {
      await host.tick()
      await host.idle()
    } finally {
      await host.close()
      await f.close()
    }
    const lines = errors.mock.calls.flat().filter((line) => String(line).includes("run failed"))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain(`run=${accepted.runId}`)
  })
})

describe("credentials in a message", () => {
  const S = "abcdEFGH1234ijklMNOP"
  it.each<[name: string, message: string, secret?: string]>([
    ["GitHub", `bad ghp_${S}`],
    ["GitHub OAuth", `bad gho_${S}`],
    ["GitHub server", `bad ghs_${S}`],
    ["GitHub fine-grained", `bad github_pat_${S}`],
    ["AWS", "bad AKIAABCDEFGH12345678", "ABCDEFGH1234"],
    ["AWS session", "bad ASIAABCDEFGH12345678", "ABCDEFGH1234"],
    ["JWT", `bad eyJhbGciOi.eyJzdWIi.${S}`],
    ["Hugging Face", `bad hf_${S}`],
    ["Slack", `bad xoxb-${S}`],
    ["PEM", `bad -----BEGIN RSA PRIVATE KEY-----\n${S}\n-----END RSA PRIVATE KEY-----`],
    ["cut PEM", `bad -----BEGIN PRIVATE KEY-----\n${S}`],
    ["Azure api-key", `bad api-key: ${S}`],
    ["Azure subscription", `bad Ocp-Apim-Subscription-Key: ${S}`],
    ["cookie", `bad Cookie: theme=dark; session=${S}`],
    ["set-cookie", `bad set-cookie: session=${S}; Path=/`],
    ["token=", `bad https://h/p?token=${S}`],
    ["sig=", `bad https://h/p?a=1&sig=${S}`],
    ["signature=", `bad https://h/p?signature=${S}`],
    ["X-Amz-Signature=", `bad https://h/p?X-Amz-Signature=${S}`],
    ["access_token=", `bad https://h/p?access_token=${S}`],
    ["password in a URL", "bad redis://:p@ss/word@host:6379", "word"],
    ["user and password in a URL", `bad postgres://me:${S}@host/db`],
    ["spaced authorization", 'bad Authorization : "Token abc def"', "def"],
    ["escaped JSON", `bad {\\"api_key\\": \\"${S}\\"}`],
    ["environment variable", `bad OPENAI_API_KEY=${S}`],
    ["bearer", `bad Bearer ${S}`],
    ["OpenAI", `bad sk-proj-${S}`],
    ["Google", `bad AIza${S}${S}`],
  ])("masks %s", (_name, message, secret = S) => {
    const line = masked(message)
    expect(line).toContain("[redacted]")
    expect(line).toContain('message="bad ')
    expect(line).not.toContain(secret)
  })

  it("leaves ordinary text alone", () => {
    const message =
      "401 no access to https://api.example.com:443/v1/models for risk-assessment-tool"
    expect(masked(message)).toContain(JSON.stringify(message))
  })

  it("keeps its cost bounded on a megabyte of near misses", () => {
    const parts = ["://a:", "eyJ", "eyJa.", "-----BEGIN ", "authorization", "api key ", "a@", "sk-"]
    for (const part of parts) {
      const error = new Error(part.repeat(Math.ceil(1_000_000 / part.length)))
      const started = performance.now()
      expect(format(error).length).toBeLessThan(1_500)
      // Generous for a loaded machine; quadratic cost over a megabyte takes minutes.
      expect(performance.now() - started).toBeLessThan(1_000)
    }
  })
})

it("escapes what would break or reorder the line", () => {
  const line = masked("a\u0085b\u2028c\u2029d\u202ee\u2066f\u007fg\nh")
  expect(line).toContain('message="a\\u0085b\\u2028c\\u2029d\\u202ee\\u2066f\\u007fg\\nh"')
})

it("quotes a caller's run id", () => {
  const line = formatRunFailure({ ...RUN, clientRunId: 'x status=200 "\n' }, new Error("m"))
  expect(line).toContain('client_run="x status=200 \\"\\n" route=')
})

it("logs the provider's labels only when they are labels", () => {
  expect(format(Object.assign(new Error("m"), { code: "a b", type: 7, requestID: "req_1" }))).toBe(
    `${PREFIX}Error message="m" request_id=req_1`,
  )
  const nested = { error: { error: { type: "overloaded_error" } } }
  expect(format(Object.assign(new Error("m"), nested))).toContain(" type=overloaded_error")
  expect(format(Object.assign(new Error("m"), { code: "sk-abcdefghijkl" }))).not.toContain("code=")
})

it.each([
  ["1", false],
  ["true", false],
  ["0", true],
  ["", true],
])("B4_LOG_ERROR_MESSAGE_DISABLED=%j", (value, logged) => {
  vi.stubEnv("B4_LOG_ERROR_MESSAGE_DISABLED", value)
  const line = format(Object.assign(new TypeError("the prompt"), { status: 400 }))
  expect(line).toContain("error=TypeError")
  expect(line).toContain("status=400")
  expect(line.includes("the prompt")).toBe(logged)
  expect(line.includes("message=")).toBe(logged)
})
