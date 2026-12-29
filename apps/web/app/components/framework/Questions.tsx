import { SiteLink } from "../ui/SiteLink"
import styles from "./framework.module.css"
import { InlineCopy } from "./InlineCopy"
import { questions } from "./question-list"

export function Questions() {
  return (
    <section data-ui="section" aria-labelledby="questions-title">
      <div data-ui="container" className={styles.split}>
        <div data-ui="section-heading">
          <h2 id="questions-title">Before you adopt it.</h2>
          <p>How it fits with LangGraph, production and Agent Workspace.</p>
          <SiteLink href="/docs/faq" data-ui="text-link" data-cta-id="framework_all_questions">
            All questions
          </SiteLink>
        </div>
        <div className={styles.questions}>
          {questions.map(({ question, answer, link }) => (
            <details key={question}>
              <summary>{question}</summary>
              <div>
                <p>
                  <InlineCopy text={answer} />
                </p>
                <SiteLink href={link.href} data-ui="text-link" data-cta-id={link.ctaId}>
                  {link.label}
                </SiteLink>
              </div>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
