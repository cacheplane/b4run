import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:https"
import { join } from "node:path"
import { defineAuth, reject } from "@b4run/sdk"
import { expect, it } from "vitest"
import { createRuntimeRequestListener } from "../src/lib/dev/runtime-server.ts"
import { qualifyRemote } from "./protocol-remote.ts"

const target = { url: "https://example.invalid", agent: "/echo#agent", token: "synthetic" }

it("refuses incomplete and unsafe remote configuration before dispatch", async () => {
  for (const change of [
    { url: "http://example.invalid" },
    { url: "https://username:password@example.invalid" },
    { url: "https://example.invalid/?secret=value" },
    { url: "https://example.invalid/#fragment" },
    { url: "https://example.invalid/prefix/%2e%2e/private" },
    { token: " " },
    { token: "bad\nheader" },
    { agent: "" },
  ]) {
    await expect(qualifyRemote({ ...target, ...change })).rejects.toThrow(
      /^Qualification failed at configuration$/,
    )
  }
})

it("requires verified TLS, bearer refusal and authenticated replay against one runtime", async () => {
  const appRoot = await mkdtemp(join(import.meta.dirname, "../.protocol-tls-"))
  try {
    const key = join(appRoot, "server.key")
    const cert = join(appRoot, "server.pem")
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=localhost",
        "-addext",
        "subjectAltName=IP:127.0.0.1",
        "-keyout",
        key,
        "-out",
        cert,
      ],
      { stdio: "ignore" },
    )
    await writeFile(join(appRoot, "package.json"), '{"type":"module"}')
    await writeFile(join(appRoot, "b4.config.ts"), "export default {}")
    const dir = join(appRoot, "src/app/echo")
    await mkdir(dir, { recursive: true })
    await writeFile(
      join(dir, "index.ts"),
      `import { Annotation, StateGraph } from "@langchain/langgraph"
const state = Annotation.Root({messages:Annotation({reducer:(a,b)=>[...(a??[]),...b],default:()=>[]})})
export const agent = new StateGraph(state)
  .addNode("reply",()=>({messages:[{role:"assistant",content:"pong"}]}))
  .addEdge("__start__","reply").addEdge("reply","__end__").compile()`,
    )
    const token = randomUUID()
    const ca = await readFile(cert)
    const runtime = await createRuntimeRequestListener({
      appRoot,
      websocket: true,
      auth: defineAuth({
        authenticate: ({ headers }) =>
          headers.authorization === `Bearer ${token}` ? { id: "probe" } : reject(401),
      }),
    })
    let bypass = ""
    const server = createServer({ key: await readFile(key), cert: ca }, (request, response) => {
      if (bypass === "HTTPS" && request.url?.startsWith("/threads/"))
        request.headers.authorization = `Bearer ${token}`
      runtime.listener(request, response)
    })
    server.on("upgrade", (request, socket, head) => {
      if (bypass === "WSS") request.headers.authorization = `Bearer ${token}`
      runtime.upgrade(request, socket, head)
    })
    try {
      server.listen(0, "127.0.0.1")
      await once(server, "listening")
      const address = server.address()
      if (!address || typeof address === "string") throw new Error("Expected TCP")
      const config = { ...target, token, url: `https://127.0.0.1:${address.port}` }
      await expect(qualifyRemote(config)).rejects.toThrow(/^Qualification failed at catalog$/)
      await expect(qualifyRemote({ ...config, token: "wrong" }, ca)).rejects.toThrow(
        /^Qualification failed at catalog$/,
      )
      await qualifyRemote(config, ca)
      bypass = "HTTPS"
      await expect(qualifyRemote(config, ca)).rejects.toThrow(
        /^Qualification failed at HTTPS refusal$/,
      )
      bypass = "WSS"
      await expect(qualifyRemote(config, ca)).rejects.toThrow(
        /^Qualification failed at WSS refusal$/,
      )
    } finally {
      server.close()
      await runtime.close()
    }
  } finally {
    await rm(appRoot, { recursive: true, force: true, maxRetries: 5 })
  }
}, 30000)
