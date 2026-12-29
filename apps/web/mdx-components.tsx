import type { MDXComponents } from "mdx/types"
import { type ComponentProps, isValidElement, type ReactNode } from "react"
import { CopyPromptButton } from "./app/components/CopyPromptButton"
import { renderApiTable, renderProseTable } from "./app/components/docs/api/ApiTable"
import { RelatedCards } from "./app/components/docs/RelatedCards"
import { Callout } from "./app/components/mdx/Callout"
import { InlineCode, Pre, RehypeFigure } from "./app/components/mdx/CodeBlock"
import { CodeGroup } from "./app/components/mdx/CodeGroup"
import { HeadingAnchor } from "./app/components/mdx/HeadingAnchor"
import { Step, Steps } from "./app/components/mdx/Steps"
import { Tab, Tabs } from "./app/components/mdx/Tabs"
import { DocsVideo } from "./app/components/turn-inspector/DocsVideo"
import { InspectMoment } from "./app/components/turn-inspector/InspectMoment"
import { InspectorLoader } from "./app/components/turn-inspector/InspectorLoader"
import { getPrompt, type PromptSlug } from "./content/prompts"

/** Plain text of a heading's children, for the self-link's accessible name. */
function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node)
  if (Array.isArray(node)) return node.map(textOf).join("")
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children)
  return ""
}

export function useMDXComponents(components: MDXComponents): MDXComponents {
  return {
    Callout,
    DocsVideo,
    TurnInspector: InspectorLoader,
    InspectMoment,
    CodeGroup,
    Steps,
    Step,
    Tabs,
    Tab,
    RelatedCards,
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
    // H2 and H3 are the linkable sections (the TOC lists exactly these), so
    // they carry the copy-link affordance. Ids stay the rehype-slug ids.
    h2: ({ children, id }) => (
      <h2 id={id} className="group/heading">
        {children}
        {id ? <HeadingAnchor id={id} label={textOf(children)} /> : null}
      </h2>
    ),
    h3: ({ children, id }) => (
      <h3 id={id} className="group/heading">
        {children}
        {id ? <HeadingAnchor id={id} label={textOf(children)} /> : null}
      </h3>
    ),
    h4: ({ children, id }) => <h4 id={id}>{children}</h4>,
    code: InlineCode,
    pre: Pre,
    figure: RehypeFigure,
    table: ({ children }) =>
      // The API reference tables render as hairline rows (matched by header row).
      renderApiTable(children) ?? (
        // A named, focusable region so keyboard users can scroll a wide table
        // (axe scrollable-region-focusable).
        <section
          data-prose-table
          aria-label="Table"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must take focus to scroll by keyboard
          tabIndex={0}
          className="my-6"
        >
          {renderProseTable(children)}
        </section>
      ),
    a: ({ children, href }) => <a href={href}>{children}</a>,
    ...components,
  }
}
