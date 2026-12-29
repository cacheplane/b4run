import { Children, isValidElement, type ReactElement, type ReactNode } from "react"

type Element = ReactElement<{
  readonly children?: ReactNode
  readonly align?: string
  readonly style?: { readonly textAlign?: string }
}>

/** Child elements of one HTML type; MDX leaves newline strings between them. */
export function childrenOf(node: ReactNode, ...types: readonly string[]): readonly Element[] {
  return Children.toArray(node).filter(
    (child): child is Element =>
      isValidElement(child) && typeof child.type === "string" && types.includes(child.type),
  )
}

export function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node)
  if (Array.isArray(node)) return node.map(textOf).join("")
  if (isValidElement(node)) return textOf((node as Element).props.children)
  return ""
}

export interface TableParts {
  readonly head: readonly string[]
  /** Each column's Markdown alignment (`---:`), when it has one. */
  readonly align: readonly (string | undefined)[]
  /** One entry per body row, holding each cell's children. */
  readonly rows: readonly (readonly ReactNode[])[]
}

/** Reads a Markdown table's React children back into header text and cells. */
export function tableParts(children: ReactNode): TableParts {
  const [thead] = childrenOf(children, "thead")
  const [tbody] = childrenOf(children, "tbody")
  const cells = (row: Element) => childrenOf(row.props.children, "th", "td")
  const [headRow] = childrenOf(thead?.props.children, "tr")
  const heads = headRow ? cells(headRow) : []
  return {
    head: heads.map((cell) => textOf(cell.props.children).trim()),
    align: heads.map((cell) => cell.props.style?.textAlign ?? cell.props.align),
    rows: childrenOf(tbody?.props.children, "tr").map((row) =>
      cells(row).map((cell) => cell.props.children),
    ),
  }
}

/** Splits a cell on its `<br />` line breaks. */
export function linesOf(cell: ReactNode): readonly ReactNode[] {
  const lines: ReactNode[][] = [[]]
  for (const child of Children.toArray(cell)) {
    if (isValidElement(child) && child.type === "br") lines.push([])
    else lines.at(-1)?.push(child)
  }
  return lines
}

/** The first link target inside a cell. */
export function hrefOf(node: ReactNode): string | undefined {
  for (const child of Children.toArray(node)) {
    if (!isValidElement(child)) continue
    const { href, children } = child.props as {
      href?: unknown
      children?: ReactNode
    }
    if (typeof href === "string") return href
    const nested = hrefOf(children)
    if (nested !== undefined) return nested
  }
  return undefined
}
