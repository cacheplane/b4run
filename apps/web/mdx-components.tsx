import type { MDXComponents } from "mdx/types"
import type { ComponentProps, ReactNode } from "react"
import { CopyPromptButton } from "./app/components/CopyPromptButton"
import { renderApiTable, renderProseTable } from "./app/components/docs/api/ApiTable"
import { tableParts, textOf } from "./app/components/docs/api/table-parts"
import { RelatedCards } from "./app/components/docs/RelatedCards"
import { Callout } from "./app/components/mdx/Callout"
import { InlineCode, Pre, RehypeFigure } from "./app/components/mdx/CodeBlock"
import { CodeGroup } from "./app/components/mdx/CodeGroup"
import { HeadingAnchor } from "./app/components/mdx/HeadingAnchor"
import { Step, Steps } from "./app/components/mdx/Steps"
import { TableRegion } from "./app/components/mdx/TableRegion"
import { Tab, Tabs } from "./app/components/mdx/Tabs"
import { AppStore } from "./app/components/phone/AppStore"
import { PhoneShots } from "./app/components/phone/PhoneShots"
import { DocsVideo } from "./app/components/turn-inspector/DocsVideo"
import { InspectMoment } from "./app/components/turn-inspector/InspectMoment"
import { InspectorLoader } from "./app/components/turn-inspector/InspectorLoader"
import { getPrompt, type PromptSlug } from "./content/prompts"

/** Inline code up to this many characters stays on one line. */
const SHORT_CODE = 24

/** A line past this many characters is prose in a code block, such as a prompt. */
const LONG_LINE = 160

function hasLongLine(code: ReactNode): boolean {
  return textOf(code)
    .split("\n")
    .some((line) => line.length > LONG_LINE)
}

/**
 * H2 and H3 are the linkable sections (the TOC lists exactly these). The row
 * holds the heading and, beside it, its self-link; ids stay the rehype-slug ids.
 */
function SectionHeading({
  level,
  id,
  children,
}: {
  readonly level: 2 | 3
  readonly id?: string | undefined
  readonly children?: ReactNode
}) {
  const Heading = `h${level}` as const
  if (!id) return <Heading>{children}</Heading>
  return (
    <div data-heading-row={level}>
      <Heading id={id}>{children}</Heading>
      <HeadingAnchor id={id} label={textOf(children)} />
    </div>
  )
}

export function useMDXComponents(components: MDXComponents): MDXComponents {
  return {
    Callout,
    DocsVideo,
    AppStore: () => <AppStore />,
    PhoneShots,
    TurnInspector: InspectorLoader,
    InspectMoment,
    CodeGroup,
    Steps,
    Step,
    Tabs,
    Tab,
    RelatedCards,
    PromptPanel: ({ children }: { children: ReactNode }) => <div data-docs-prompt>{children}</div>,
    // `promptSlug` resolves to the same registered prompt the page actions
    // menu copies, so a page never offers two different "agent prompts".
    CopyPromptButton: ({
      promptSlug,
      prompt,
      ...props
    }: Omit<ComponentProps<typeof CopyPromptButton>, "prompt"> & {
      readonly promptSlug?: PromptSlug
      readonly prompt?: string
    }) => (
      <CopyPromptButton
        {...props}
        prompt={promptSlug ? getPrompt(promptSlug).body : (prompt ?? "")}
      />
    ),
    // Text, lists, headings and tables are styled by element in prose.css and
    // ui.css; an override exists here only where a page needs behaviour.
    // `id` comes from rehype-slug and is the in-page anchor target — every
    // heading override has to pass it through, at every level.
    h1: ({ children, id }) => <h1 id={id}>{children}</h1>,
    h2: ({ children, id }) => (
      <SectionHeading level={2} id={id}>
        {children}
      </SectionHeading>
    ),
    h3: ({ children, id }) => (
      <SectionHeading level={3} id={id}>
        {children}
      </SectionHeading>
    ),
    h4: ({ children, id }) => <h4 id={id}>{children}</h4>,
    code: ({ children, className }: { children?: ReactNode; className?: string }) => (
      <InlineCode
        short={textOf(children).length <= SHORT_CODE}
        {...(className !== undefined ? { className } : {})}
      >
        {children}
      </InlineCode>
    ),
    // Measured here, so a long prompt arrives wrapped from the server.
    pre: ({ children, ...props }: ComponentProps<typeof Pre>) => (
      <Pre {...props} {...(hasLongLine(children) ? { "data-long-lines": true } : {})}>
        {children}
      </Pre>
    ),
    figure: RehypeFigure,
    table: ({ children }) =>
      // The API reference tables render as hairline rows (matched by header row).
      renderApiTable(children) ?? (
        <TableRegion columns={tableParts(children).head}>{renderProseTable(children)}</TableRegion>
      ),
    a: ({ children, href }) => <a href={href}>{children}</a>,
    ...components,
  }
}
