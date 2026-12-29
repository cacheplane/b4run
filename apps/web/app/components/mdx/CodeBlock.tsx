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
  useEffect,
  useRef,
  useState,
} from "react"
import { copyCodeEventFor, track } from "../../lib/analytics/client"
import { CopyStatus, useCopyFeedback } from "../copy-feedback"
import { Icon } from "../ui/Icon"

interface PreProps extends HTMLAttributes<HTMLPreElement> {
  readonly children?: ReactNode
  readonly "data-language"?: string
  readonly "data-theme"?: string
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
  const title = (rest as Record<string, unknown>)["data-rehype-pretty-code-title"] as
    | string
    | undefined
  const language = rest["data-language"]

  if (headless) {
    return (
      <ScrollEdges scrollerRef={ref}>
        <pre ref={ref} {...(className ? { className } : {})} {...rest}>
          {children}
        </pre>
      </ScrollEdges>
    )
  }

  const label = tabLabel(language, title)

  return (
    <div data-code-frame className="my-6">
      <CodeHeaderRow
        left={<TabPill label={label} active />}
        right={
          <CopyButton
            getText={() => ref.current?.textContent ?? ""}
            {...(language ? { language } : {})}
          />
        }
      />
      <ScrollEdges scrollerRef={ref}>
        <pre ref={ref} {...(className ? { className } : {})} {...rest}>
          {children}
        </pre>
      </ScrollEdges>
    </div>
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
      {/* Tabs wrap onto a second row rather than scroll: a scrolling strip
          is a keyboard-unreachable scroll region (axe scrollable-region-focusable). */}
      <div className="flex min-w-0 flex-wrap items-center gap-x-4">{left}</div>
      <div>{right}</div>
    </div>
  )
}

/** File paths may break after each "/" before any mid-name break. */
function breakablePath(label: string): ReactNode {
  const parts = label.split("/")
  return parts.map((part, i) =>
    i < parts.length - 1 ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: path segments are positional
      <Fragment key={i}>
        {part}/<wbr />
      </Fragment>
    ) : (
      part
    ),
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
        {breakablePath(label)}
      </button>
    )
  }
  return (
    <span data-code-tab data-active={active}>
      {breakablePath(label)}
    </span>
  )
}

/**
 * Copies `getText()` and shows the result beside the button in a live region.
 */
export function CopyButton({
  getText,
  language,
}: {
  readonly getText: () => string
  readonly language?: string
}) {
  const { state, copy } = useCopyFeedback()
  const copied = state === "copied"
  return (
    <span className="inline-flex items-center gap-2">
      <CopyStatus state={state} className="text-xs text-ink-muted" />
      <button
        type="button"
        onClick={() => {
          void copy(getText())
          const event = copyCodeEventFor(window.location.pathname)
          if (event) track(event, { ...(language ? { code_lang: language } : {}) })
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
 * Wraps a horizontally scrolling `<pre>` with a hairline on whichever edge has
 * more code beyond it, so clipped lines read as scrollable ([data-code-edge]
 * in ui.css).
 */
function ScrollEdges({
  scrollerRef,
  children,
}: {
  readonly scrollerRef: RefObject<HTMLPreElement | null>
  readonly children: ReactNode
}) {
  const [edges, setEdges] = useState({ start: false, end: false })
  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const update = () => {
      const max = scroller.scrollWidth - scroller.clientWidth
      const start = scroller.scrollLeft > 1
      const end = max - scroller.scrollLeft > 1
      setEdges((prev) => (prev.start === start && prev.end === end ? prev : { start, end }))
    }
    update()
    scroller.addEventListener("scroll", update, { passive: true })
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update)
    observer?.observe(scroller)
    return () => {
      scroller.removeEventListener("scroll", update)
      observer?.disconnect()
    }
  }, [scrollerRef])
  return (
    <div className="relative">
      {children}
      {edges.start ? <span aria-hidden data-code-edge="start" /> : null}
      {edges.end ? <span aria-hidden data-code-edge="end" /> : null}
    </div>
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
  let title: string | undefined
  let preLanguage: string | undefined
  let preChild: ReactNode = null

  for (const c of Children.toArray(children)) {
    if (!isValidElement(c)) continue
    const props = (c.props ?? {}) as Record<string, unknown> & { children?: ReactNode }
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
      <RehypeFigureHeader
        label={label}
        preChild={preChild}
        {...(preLanguage ? { language: preLanguage } : {})}
      />
      <HeadlessPreContext.Provider value={true}>{preChild}</HeadlessPreContext.Provider>
    </figure>
  )
}

function RehypeFigureHeader({
  label,
  preChild,
  language,
}: {
  label: string
  preChild: ReactNode
  language?: string
}) {
  const ref = useRef<HTMLSpanElement>(null)
  // The DOM <pre> is the next sibling of this header; resolve via the
  // wrapping figure to find it.
  const text = () => ref.current?.closest("figure")?.querySelector("pre")?.textContent ?? ""
  // Silence preChild-unused warning when the header doesn't need it:
  void preChild
  return (
    <span ref={ref}>
      <CodeHeaderRow
        left={<TabPill label={label} active />}
        right={<CopyButton getText={text} {...(language ? { language } : {})} />}
      />
    </span>
  )
}

export function InlineCode({
  children,
  className,
}: {
  readonly children?: ReactNode
  readonly className?: string
}) {
  return <code className={`mdx-inline-code ${className ?? ""}`}>{children}</code>
}
