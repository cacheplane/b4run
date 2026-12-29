import { Button } from "../ui/Button"
import { CopyCommand } from "../ui/CopyCommand"
import { LastMile } from "./checklist/LastMile"
import { DemoVideo } from "./demo/DemoVideo"
import { Guardrails } from "./gates/Guardrails"
import { prepareGates } from "./gates/prepare"
import styles from "./homepage.module.css"
import { ScaffoldTerminal } from "./ScaffoldTerminal"
import { scaffoldTree } from "./scaffold-tree"
import { prepareRouteShapes, prepareShapeTool } from "./shapes/prepare"
import { RouteShapes } from "./shapes/RouteShapes"
import { prepareDeployTargets } from "./ship/prepare"
import { TestAndShip } from "./ship/TestAndShip"
import { FolderTour } from "./tour/FolderTour"
import { prepareFolderTour } from "./tour/prepare"

const createCommand = scaffoldTree.command

/** The framework landing page (/framework). */
export async function DeveloperHome() {
  const [tour, gates, shapes, shapeTool, targets] = await Promise.all([
    prepareFolderTour(),
    prepareGates(),
    prepareRouteShapes(),
    prepareShapeTool(),
    prepareDeployTargets(),
  ])
  return (
    <main id="content" tabIndex={-1} data-signal-surface="framework">
      <section data-ui="section" className={styles.hero} aria-labelledby="framework-title">
        <div data-ui="container">
          <div className={styles.heroGrid}>
            <div className={styles.heroCopy}>
              <h1 id="framework-title" className="text-display">
                Ridiculous speed.
                <br />
                Readable code.
              </h1>
              <p className={`text-lede ${styles.lede}`}>
                An agent framework, the way I’d build it. Write the agent in TypeScript, give it
                tools, and set its limits. You ship code you can actually read.
              </p>
              <p className={styles.runtime}>Runs on LangGraph.js. You keep the graph.</p>
              <div className={styles.actions}>
                <Button href="/docs/getting-started" data-cta-id="framework_get_started">
                  Get started
                </Button>
                <CopyCommand
                  command={createCommand}
                  surface="framework"
                  className={styles.command ?? ""}
                />
              </div>
            </div>
            <div className={styles.heroVisual}>
              <ScaffoldTerminal />
            </div>
          </div>
        </div>
      </section>
      <FolderTour {...tour} />
      <Guardrails {...gates} />
      <RouteShapes code={shapes} tool={shapeTool} />
      <TestAndShip code={targets} />
      <LastMile />
      <DemoVideo />
      <section data-ui="section" aria-labelledby="run-title">
        <div data-ui="container" className={styles.closing}>
          <div data-ui="panel" data-tone="tint" className={styles.takeaway}>
            <div>
              <h2 id="run-title" className="text-section">
                Build your own agent.
              </h2>
              <p>Scaffold a new B4 app with one command.</p>
            </div>
            <div className={styles.actions}>
              <CopyCommand
                command={createCommand}
                surface="framework"
                className={styles.command ?? ""}
              />
              <Button href="/docs/getting-started" data-cta-id="framework_get_started_closing">
                Get started
              </Button>
            </div>
          </div>
        </div>
      </section>
    </main>
  )
}
