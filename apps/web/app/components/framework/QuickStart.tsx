import type { ReactNode } from "react"
import { getPrompt } from "../../../content/prompts"
import { CopyPromptButton } from "../CopyPromptButton"
import { Button } from "../ui/Button"
import { SiteLink } from "../ui/SiteLink"
import type { FixtureId } from "./fixtures"
import styles from "./framework.module.css"
import { InlineCopy } from "./InlineCopy"

export const quickStartSteps = [
  {
    code: "qs-create",
    title: "Create the app",
    copy: "Your first agent is in `src/app/hello/`.",
  },
  {
    code: "qs-tool",
    title: "Add a tool",
    copy: "Save a file in `tools/`. Nothing to register.",
  },
  {
    code: "qs-run",
    title: "Run it",
    copy: "The dev server reloads as you edit. Send it a message with `npx b4 run /hello`.",
  },
] as const satisfies readonly {
  readonly code: FixtureId
  readonly title: string
  readonly copy: string
}[]

export function QuickStart({ code }: { readonly code: Readonly<Record<FixtureId, ReactNode>> }) {
  return (
    <section data-ui="section" aria-labelledby="quick-start-title">
      <div data-ui="container">
        <div data-ui="section-heading">
          <h2 id="quick-start-title">Running in five minutes.</h2>
          <p>You need Node.js 24 or later, npm 11 and an OpenAI API key.</p>
        </div>
        <ol className={styles.steps}>
          {quickStartSteps.map((step, index) => (
            <li key={step.code}>
              <h3>
                <span data-step-number aria-hidden="true">
                  {index + 1}
                </span>
                {step.title}
              </h3>
              <p>
                <InlineCopy text={step.copy} />
              </p>
              {code[step.code]}
            </li>
          ))}
        </ol>
        <div className={styles.exits}>
          <Button href="/docs/getting-started" variant="accent" data-cta-id="framework_quickstart">
            Open the quickstart
          </Button>
          <CopyPromptButton
            prompt={getPrompt("scaffold").body}
            label="Copy a prompt for your coding agent"
            variant="page"
            ctaId="framework_copy_prompt"
          />
          <SiteLink
            href="/docs/migrating-from-langgraph"
            data-ui="text-link"
            data-cta-id="framework_migrate"
          >
            Bring your LangGraph graph
          </SiteLink>
        </div>
      </div>
    </section>
  )
}
