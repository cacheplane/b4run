import "server-only"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { webContentRoot } from "../../../lib/content-root"

export type FixtureId =
  | "agent"
  | "tool"
  | "approval"
  | "memory"
  | "protocol"
  | "reply"
  | "test"
  | "build"
  | "qs-create"
  | "qs-tool"
  | "qs-run"

export interface Fixture {
  /** What the panel's title bar says: the file's path in the reader's app. */
  readonly title: string
  readonly lang: "ts" | "bash" | "http"
  readonly source: string
}

const TERMINAL = "Terminal"
const AGENT = "src/app/support-bot/index.ts"
const TOOL = "src/app/support-bot/tools/refundOrder.ts"
const MEMORY = "src/app/support-bot/memory.ts"
const CLIENT = "client/support-bot.ts"
const LOCAL_TIME = "src/app/hello/tools/getLocalTime.ts"

/** Each fixture is a real file under `fixtures/`; the TypeScript ones typecheck with the site. */
const FIXTURES: Readonly<
  Record<FixtureId, Pick<Fixture, "title" | "lang"> & { readonly file: string }>
> = {
  agent: { title: AGENT, lang: "ts", file: `support-bot-plain/${AGENT}` },
  tool: { title: TOOL, lang: "ts", file: `support-bot/${TOOL}` },
  approval: { title: AGENT, lang: "ts", file: `support-bot/${AGENT}` },
  memory: { title: MEMORY, lang: "ts", file: `support-bot/${MEMORY}` },
  protocol: { title: "HTTP", lang: "http", file: "support-bot/requests.http" },
  reply: { title: CLIENT, lang: "ts", file: `support-bot/${CLIENT}` },
  // Not named *.test.ts on disk, so the site's own suite does not collect it.
  test: { title: "test/agent.test.ts", lang: "ts", file: "support-bot/test/agent.harness.ts" },
  build: { title: TERMINAL, lang: "bash", file: "support-bot/build.sh" },
  "qs-create": { title: TERMINAL, lang: "bash", file: "my-agent/create.sh" },
  "qs-tool": { title: LOCAL_TIME, lang: "ts", file: `my-agent/${LOCAL_TIME}` },
  "qs-run": { title: TERMINAL, lang: "bash", file: "my-agent/run.sh" },
}

export const FIXTURE_IDS = Object.keys(FIXTURES) as readonly FixtureId[]

/** Read while the page builds: /framework is static, so no request reads these files. */
export function fixture(id: FixtureId): Fixture {
  const { title, lang, file } = FIXTURES[id]
  const root = join(webContentRoot(), "../app/components/framework/fixtures")
  return { title, lang, source: readFileSync(join(root, file), "utf8").trimEnd() }
}
