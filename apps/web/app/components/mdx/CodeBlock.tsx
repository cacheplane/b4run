"use client"

import {
  Children,
  createContext,
  Fragment,
  type HTMLAttributes,
  isValidElement,
  type ReactNode,
  type RefObject,
  useContext,
  useRef,
  useState,
} from "react"
import { copyCodeEventFor, track } from "../../lib/analytics/client"
import { SIGNAL_EVENTS, type SignalSurface } from "../../lib/analytics/events"
import { CopyStatus, useCopyFeedback } from "../copy-feedback"
import { Icon } from "../ui/Icon"
import { type ScrollEdges, useScrollEdges } from "./use-scroll-edges"

interface PreProps extends HTMLAttributes<HTMLPreElement> {
  readonly children?: ReactNode
  readonly "data-language"?: string
  readonly "data-theme"?: string
  /** A line too long to be code, such as a prompt (mdx-components.tsx). */
  readonly "data-long-lines"?: boolean
}

/**
 * When a `<Pre>` is rendered inside a `<CodeGroup>`, the group owns the chrome
 * (frame + header). We use this context to tell the inner `<Pre>` to render
 * just its code body, with no border or header bar.
 */
export const HeadlessPreContext = createContext(false)

const LANGUAGE_LABELS: Record<string, string> = {
  bash: "bash",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  ts: "ts",
  typescript: "ts",
  tsx: "tsx",
  js: "js",
  javascript: "js",
  jsx: "jsx",
  json: "json",
  text: "text",
  plaintext: "text",
  md: "md",
  markdown: "md",
  yaml: "yaml",
  yml: "yaml",
  html: "html",
  css: "css",
}

export function tabLabel(language: string | undefined, title: string | undefined): string {
  if (title) return title
  if (!language) return "code"
  return LANGUAGE_LABELS[language.toLowerCase()] ?? language
}

export function Pre({ children, className, ...rest }: PreProps) {
  const ref = useRef<HTMLPreElement>(null)
  const headless = useContext(HeadlessPreContext)
  const wrap = useCodeWrap({ initial: rest["data-long-lines"] === true })
  const title = (rest as Record<string, unknown>)["data-rehype-pretty-code-title"] as
    | string
    | undefined
  const language = rest["data-language"]

  if (headless) {
    return (
      <pre ref={ref} {...(className ? { className } : {})} {...rest}>
        {children}
      </pre>
    )
  }

  const label = tabLabel(language, title)

  return (
    <div data-code-frame className="my-6">
      <CodeHeaderRow
        left={<TabPill label={label} active />}
        right={
          <>
            <WrapButton wrap={wrap} />
            <CopyButton
              getText={() => ref.current?.textContent ?? ""}
              {...(language ? { language } : {})}
            />
          </>
        }
      />
      <CodeBody wrap={wrap}>
        <pre ref={ref} {...(className ? { className } : {})} {...rest}>
          {children}
        </pre>
      </CodeBody>
    </div>
  )
}

export interface CodeWrap {
  readonly ref: RefObject<HTMLDivElement | null>
  readonly wrapped: boolean
  readonly edges: ScrollEdges
  readonly toggle: () => void
}

/**
 * Whether a block's long lines wrap. Code scrolls sideways and a prompt wraps
 * until the reader says otherwise. `contentKey` changes when the block does.
 */
export function useCodeWrap({
  initial,
  contentKey,
}: {
  readonly initial: boolean
  readonly contentKey?: string
}): CodeWrap {
  const ref = useRef<HTMLDivElement>(null)
  const [choice, setChoice] = useState<boolean | null>(null)
  const wrapped = choice ?? initial
  const edges = useScrollEdges(ref, {
    selector: "pre",
    contentKey: `${contentKey}:${wrapped}`,
  })
  return { ref, wrapped, edges, toggle: () => setChoice(!wrapped) }
}

/** The code under the header, with its cut-off edges marked. */
export function CodeBody({
  wrap,
  children,
  ...rest
}: {
  readonly wrap: CodeWrap
  readonly children: ReactNode
} & HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...rest}
      ref={wrap.ref}
      data-code-body
      data-scroll-edges={wrap.edges}
      {...(wrap.wrapped ? { "data-wrapped": true } : {})}
    >
      {children}
    </div>
  )
}

/** Offered only where a line runs past the edge, or did before it wrapped. */
export function WrapButton({ wrap }: { readonly wrap: CodeWrap }) {
  if (!wrap.wrapped && wrap.edges === "none") return null
  return (
    <button
      type="button"
      data-code-wrap
      aria-pressed={wrap.wrapped}
      aria-label="Wrap long lines"
      onClick={wrap.toggle}
    >
      Wrap
    </button>
  )
}

/**
 * Header bar above the code body, in docs and on the marketing pages: file
 * name or tabs on the left, the copy button (and any source link) on the
 * right. Presentation lives in ui.css under `[data-code-frame]`.
 */
export function CodeHeaderRow({
  left,
  right,
}: {
  readonly left: ReactNode
  readonly right: ReactNode
}) {
  return (
    <div data-code-header>
      <div>{left}</div>
      <div>{right}</div>
    </div>
  )
}

/** A file name: plain text for a single block, a pill tab when it has an `onClick`. */
export function TabPill({
  label,
  active,
  onClick,
  id,
  controls,
}: {
  readonly label: string
  readonly active: boolean
  readonly onClick?: () => void
  readonly id?: string
  readonly controls?: string
}) {
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        data-code-tab
        role="tab"
        aria-selected={active}
        tabIndex={active ? 0 : -1}
        {...(id ? { id } : {})}
        {...(controls ? { "aria-controls": controls } : {})}
      >
        {label}
      </button>
    )
  }
  return (
    <span data-code-tab data-active={active}>
      <span>
        {label.split(/(?<=\/)/).map((part, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: segments are positional
          <Fragment key={i}>
            {i > 0 && <wbr />}
            {part}
          </Fragment>
        ))}
      </span>
    </span>
  )
}

/**
 * Copies `getText()` and shows the result beside the button in a live region.
 * With an `installSurface` the block is the install command, so a copy is
 * reported as one, exactly as `CopyCommand` does.
 */
export function CopyButton({
  getText,
  language,
  installSurface,
}: {
  readonly getText: () => string
  readonly language?: string
  readonly installSurface?: SignalSurface
}) {
  const { state, copy } = useCopyFeedback()
  const copied = state === "copied"
  return (
    <span className="inline-flex items-center gap-2">
      <CopyStatus state={state} className="text-micro text-ink-muted" />
      <button
        type="button"
        onClick={async () => {
          if (installSurface) {
            const surface = installSurface
            track(SIGNAL_EVENTS.siteInstallCommandCopyClick, { surface })
            if (await copy(getText())) track(SIGNAL_EVENTS.siteInstallCommandCopied, { surface })
            return
          }
          const source_page = window.location.pathname
          const event = copyCodeEventFor(source_page)
          const properties = language ? { code_lang: language } : {}
          if (event) track(event, properties)
          if ((await copy(getText())) && event) {
            const success =
              event === SIGNAL_EVENTS.docsCopyCodeClick
                ? SIGNAL_EVENTS.docsCodeCopied
                : SIGNAL_EVENTS.blogCodeCopied
            track(success, { ...properties, source_page })
          }
        }}
        aria-label="Copy code"
        data-code-copy
        data-copied={copied}
      >
        <Icon name={copied ? "check" : "copy"} />
      </button>
    </span>
  )
}

/**
 * MDX `<figure>` mapping for rehype-pretty-code output. When a fence carries a
 * `title="..."` meta, the plugin wraps the code in a `<figure>` containing a
 * `<figcaption>` (the title) and the `<pre>`. Without this mapping, the
 * figcaption renders as plain text above the code block. RehypeFigure absorbs
 * the figcaption into the standard header chrome and renders the inner Pre
 * headless.
 */
// Recursively pull the first non-empty string descendant out of a React node.
// Used to extract the figcaption's title text regardless of whether MDX
// delivers it as a bare string, an array, or nested inside a wrapper element —
// hydration mismatches happen when server and client see different shapes here.
function extractTextContent(node: ReactNode): string | undefined {
  if (typeof node === "string") {
    const trimmed = node.trim()
    return trimmed.length > 0 ? trimmed : undefined
  }
  if (typeof node === "number") return String(node)
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = extractTextContent(child)
      if (found) return found
    }
    return undefined
  }
  if (isValidElement(node)) {
    const props = (node.props ?? {}) as { children?: ReactNode }
    return extractTextContent(props.children)
  }
  return undefined
}

export function RehypeFigure({
  children,
  ...rest
}: {
  readonly children?: ReactNode
} & Record<string, unknown>) {
  const isRehype = rest["data-rehype-pretty-code-figure"] !== undefined
  // Walk children deterministically with Children.toArray so server and client
  // see the same shape — manual iteration on a possibly-single-child `children`
  // was producing different `el.props` reads under hydration in some MDX
  // configurations.
  const parts = Children.toArray(children).filter(isValidElement)
  const wrap = useCodeWrap({
    initial: parts.some(({ props }) => (props as PreProps)["data-long-lines"] === true),
  })
  let title: string | undefined
  let preLanguage: string | undefined
  let preChild: ReactNode = null

  for (const c of parts) {
    const props = (c.props ?? {}) as Record<string, unknown> & {
      children?: ReactNode
    }
    if (c.type === "figcaption") {
      const direct = props["data-rehype-pretty-code-title"]
      if (typeof direct === "string" && direct.length > 0) {
        title = direct
      } else {
        title = extractTextContent(props.children)
      }
      continue
    }
    // Otherwise treat as the inner Pre (or anything else passed through).
    const lang = props["data-language"]
    if (typeof lang === "string") preLanguage = lang
    preChild = c
  }

  if (!isRehype || !preChild) {
    return <figure {...rest}>{children}</figure>
  }

  const label = tabLabel(preLanguage, title)

  return (
    <figure data-code-frame {...rest} className="my-6">
      <CodeHeaderRow
        left={<TabPill label={label} active />}
        right={
          <>
            <WrapButton wrap={wrap} />
            <CopyButton
              getText={() => wrap.ref.current?.textContent ?? ""}
              {...(preLanguage ? { language: preLanguage } : {})}
            />
          </>
        }
      />
      <CodeBody wrap={wrap}>
        <HeadlessPreContext.Provider value={true}>{preChild}</HeadlessPreContext.Provider>
      </CodeBody>
    </figure>
  )
}

export function InlineCode({
  children,
  className,
  short = false,
}: {
  readonly children?: ReactNode
  readonly className?: string
  /** Stays on one line. Measured on the server (mdx-components.tsx). */
  readonly short?: boolean
}) {
  return (
    <code
      className={`mdx-inline-code ${className ?? ""}`}
      {...(short ? { "data-short": true } : {})}
    >
      {children}
    </code>
  )
}
