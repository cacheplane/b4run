"use client"

import { Children, isValidElement, type ReactElement, type ReactNode, useId, useState } from "react"
import {
  CodeBody,
  CodeHeaderRow,
  CopyButton,
  HeadlessPreContext,
  TabPill,
  tabLabel,
  useCodeWrap,
  WrapButton,
} from "./CodeBlock"
import { useSectionName } from "./section-name"
import { onTabListKeyDown } from "./tablist"

interface CodeGroupProps {
  readonly children: ReactNode
}

interface PreElementProps {
  readonly "data-language"?: string
  readonly "data-long-lines"?: boolean
  readonly children?: ReactNode
}

interface FigureChildProps {
  readonly children?: ReactNode
}

interface FigCaptionProps {
  readonly children?: ReactNode
  readonly "data-rehype-pretty-code-title"?: string
}

interface NormalizedBlock {
  readonly key: string
  readonly label: string
  readonly pre: ReactElement<PreElementProps>
}

// Detect elements by prop shape rather than type identity. In the Next.js App
// Router, MDX (rendered as a server component) hands components to CodeGroup
// (a client component) as client-reference objects — not the literal imported
// functions — so `child.type === Pre` does not match. Props are stable across
// that boundary.
function isPreElement(node: unknown): node is ReactElement<PreElementProps> {
  if (!isValidElement(node)) return false
  if (node.type === "figcaption") return false
  const props = (node.props ?? {}) as Record<string, unknown>
  if (props["data-rehype-pretty-code-figure"] !== undefined) return false
  return typeof props["data-language"] === "string"
}

function isFigureElement(node: unknown): node is ReactElement<FigureChildProps> {
  if (!isValidElement(node)) return false
  const props = (node.props ?? {}) as Record<string, unknown>
  return props["data-rehype-pretty-code-figure"] !== undefined
}

function isFigCaption(node: unknown): node is ReactElement<FigCaptionProps> {
  return isValidElement(node) && node.type === "figcaption"
}

function extractTitle(captionProps: FigCaptionProps): string | undefined {
  const direct = captionProps["data-rehype-pretty-code-title"]
  if (typeof direct === "string" && direct.length > 0) return direct
  let title: string | undefined
  Children.forEach(captionProps.children, (c) => {
    if (typeof c === "string" && c.length > 0 && !title) title = c
  })
  return title
}

function normalizeBlock(child: ReactNode, index: number): NormalizedBlock | null {
  if (!isValidElement(child)) return null

  // Case 1: bare <Pre> — fence without a title meta.
  if (isPreElement(child)) {
    const language = child.props["data-language"]
    const label = tabLabel(language, undefined) || `File ${index + 1}`
    return { key: `${index}:${language ?? "pre"}`, label, pre: child }
  }

  // Case 2: figure wrapping figcaption + Pre — fence with a title meta. The
  // figure may be a literal `<figure>` element or a mapped `RehypeFigure`
  // component; both expose `data-rehype-pretty-code-figure` on their props.
  if (isFigureElement(child)) {
    let title: string | undefined
    let pre: ReactElement<PreElementProps> | null = null
    Children.forEach(child.props.children, (grand) => {
      if (isFigCaption(grand)) {
        title = extractTitle(grand.props)
      } else if (isPreElement(grand)) {
        pre = grand
      }
    })
    if (!pre) return null
    const inner: ReactElement<PreElementProps> = pre
    const language = inner.props["data-language"]
    const label = title ?? tabLabel(language, undefined) ?? `File ${index + 1}`
    return { key: `${index}:${title ?? language ?? "pre"}`, label, pre: inner }
  }

  return null
}

export function CodeGroup({ children }: CodeGroupProps) {
  const blocks = Children.toArray(children)
    .map((c, i) => normalizeBlock(c, i))
    .filter((b): b is NormalizedBlock => b !== null)

  const [active, setActive] = useState(0)
  const current = blocks[active] ?? blocks[0]
  const wrap = useCodeWrap({
    initial: current?.pre.props["data-long-lines"] === true,
    ...(current ? { contentKey: current.key } : {}),
  })
  const id = useId()
  const name = useSectionName(wrap.ref, "Code examples")

  if (!current) return null

  return (
    <div data-code-frame className="my-6">
      <CodeHeaderRow
        left={
          // One row that scrolls sideways; the selected tab is focusable, so
          // the strip is reachable by keyboard.
          <div
            role="tablist"
            aria-label={name}
            data-code-tabs
            onKeyDown={(event) => onTabListKeyDown(event, active, setActive)}
          >
            {blocks.map((b, i) => (
              <TabPill
                key={b.key}
                label={b.label}
                active={active === i}
                onClick={() => setActive(i)}
                id={`${id}-tab-${i}`}
                controls={`${id}-panel`}
              />
            ))}
          </div>
        }
        right={
          <>
            <WrapButton wrap={wrap} />
            <CopyButton
              // Per tab, so "Copied" never carries over to code that was not.
              key={current.key}
              getText={() => wrap.ref.current?.textContent ?? ""}
              {...(current.pre.props["data-language"]
                ? { language: current.pre.props["data-language"] }
                : {})}
            />
          </>
        }
      />
      <CodeBody
        wrap={wrap}
        role="tabpanel"
        id={`${id}-panel`}
        aria-labelledby={`${id}-tab-${active}`}
      >
        <HeadlessPreContext.Provider value={true}>{current.pre}</HeadlessPreContext.Provider>
      </CodeBody>
    </div>
  )
}
