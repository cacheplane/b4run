import { DocExcerpt, DocLinkTag, type DocNode, TSDocParser } from "@microsoft/tsdoc"

const parser = new TSDocParser()

// Return text, never HTML or executable MDX. Both malformed and well-formed
// TSDoc links are untrusted, including those in comments copied from upstream.
function render(node?: DocNode): string {
  if (!node) return ""
  if (node instanceof DocLinkTag)
    return node.linkText ?? node.codeDestination?.emitAsTsdoc() ?? node.urlDestination ?? ""
  if (node instanceof DocExcerpt) return node.content.toString()
  return node.getChildNodes().map(render).join("")
}

export function docs(comment = "") {
  const doc = parser.parseString(comment).docComment
  const block = (node?: DocNode) =>
    render(node)
      .replace(/\b(?:javascript|data(?=:\S)|vbscript)\s*:/gi, "")
      .trim()
  const custom = (tag: string) =>
    doc.customBlocks.filter((b) => b.blockTag.tagName === tag).map((b) => block(b.content))
  const fenced: string[] = []
  const summary = block(doc.summarySection)
    .replace(/^```[\w-]*[ \t]*\n([\s\S]*?)\n```[ \t]*$/gm, (_, code: string) => {
      fenced.push(code)
      return ""
    })
    .trim()
  return {
    summary,
    remarks: [
      block(doc.remarksBlock?.content),
      ...custom("@defaultValue").map((x) => `Default: ${x}`),
    ]
      .filter(Boolean)
      .join("\n\n"),
    examples: [
      ...fenced,
      ...custom("@example").map((e) => e.replace(/^```\w*\s*\n([\s\S]*?)\n```$/, "$1")),
    ],
    deprecated: block(doc.deprecatedBlock?.content),
    throws: custom("@throws"),
    params: new Map(doc.params.blocks.map((item) => [item.parameterName, block(item.content)])),
    returns: block(doc.returnsBlock?.content),
  }
}
