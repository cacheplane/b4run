import type { CtaId } from "../../lib/analytics/events"
import { SiteLink } from "../ui/SiteLink"
import styles from "./framework.module.css"
import { InlineCopy } from "./InlineCopy"
import { type Question, questions } from "./question-list"

interface QuestionLink {
  readonly label: string
  readonly href: string
  readonly ctaId: CtaId
}

/** Heading on the left, questions that open on the right. */
export function QuestionList({
  title,
  lead,
  all,
  items,
}: {
  readonly title: string
  readonly lead: string
  readonly all: QuestionLink
  /** An answer is one paragraph, or a few. */
  readonly items: readonly (Omit<Question, "answer"> & {
    readonly answer: string | readonly string[]
  })[]
}) {
  return (
    <section data-ui="section" aria-labelledby="questions-title">
      <div data-ui="container" className={styles.split}>
        <div data-ui="section-heading">
          <h2 id="questions-title">{title}</h2>
          <p>{lead}</p>
          <SiteLink href={all.href} data-ui="text-link" data-cta-id={all.ctaId}>
            {all.label}
          </SiteLink>
        </div>
        <div className={styles.questions}>
          {items.map(({ question, answer, link }) => (
            <details key={question}>
              <summary>{question}</summary>
              <div>
                {(typeof answer === "string" ? [answer] : answer).map((paragraph) => (
                  <p key={paragraph}>
                    <InlineCopy text={paragraph} />
                  </p>
                ))}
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

export function Questions() {
  return (
    <QuestionList
      title="Before you adopt it."
      lead="How it fits with LangGraph, production and Agent Workspace."
      all={{ label: "All questions", href: "/docs/faq", ctaId: "framework_all_questions" }}
      items={questions}
    />
  )
}
