import type { ReactNode } from "react"
import { getAllPosts } from "../blog/post-index"
import { Architecture } from "./Architecture"
import { Articles } from "./Articles"
import { CapabilitySection } from "./CapabilitySection"
import { Closing } from "./Closing"
import { CodeFixture } from "./CodeFixture"
import { capabilities } from "./capabilities"
import { clipAvailable } from "./clips"
import { currentArticles } from "./current-articles"
import { FIXTURE_IDS, type FixtureId } from "./fixtures"
import styles from "./framework.module.css"
import { Hero } from "./Hero"
import { LogoBand } from "./LogoBand"
import { Ownership } from "./Ownership"
import { Questions } from "./Questions"
import { QuickStart } from "./QuickStart"
import { frameworkVersion } from "./version"

/** Two panels show index.ts-like files or a terminal; each region needs its own name. */
const CODE_LABELS: Partial<Record<FixtureId, string>> = {
  build: "Build command",
  "qs-create": "Create the app",
  "qs-run": "Run the app",
}

async function codePanels(): Promise<Readonly<Record<FixtureId, ReactNode>>> {
  const lines = new Map(capabilities.map((capability) => [capability.code, capability.lines]))
  const panels = await Promise.all(
    FIXTURE_IDS.map(async (id) => {
      const label = CODE_LABELS[id]
      const panel = await CodeFixture({
        id,
        lines: lines.get(id) ?? [],
        ...(label ? { label } : {}),
      })
      return [id, panel] as const
    }),
  )
  return Object.fromEntries(panels) as Record<FixtureId, ReactNode>
}

/** The framework landing page (/framework). */
export async function FrameworkHome() {
  const code = await codePanels()
  return (
    <main id="content" tabIndex={-1} data-signal-surface="framework">
      <Hero version={frameworkVersion()} />
      <LogoBand />
      <section data-ui="section" aria-labelledby="capabilities-title">
        <div data-ui="container">
          <div data-ui="section-heading">
            <h2 id="capabilities-title">Everything around the agent, in the folder.</h2>
            <p>Tools, approvals, memory, tests and build targets are files in your project.</p>
          </div>
          <div className={styles.capabilities}>
            {capabilities.map((capability) => (
              <CapabilitySection
                key={capability.id}
                capability={capability}
                code={code[capability.code]}
                filmReady={clipAvailable(capability.id)}
              />
            ))}
          </div>
        </div>
      </section>
      <QuickStart code={code} />
      <Architecture />
      <Ownership />
      <Questions />
      <Articles posts={currentArticles(getAllPosts(), 3)} />
      <Closing />
    </main>
  )
}
