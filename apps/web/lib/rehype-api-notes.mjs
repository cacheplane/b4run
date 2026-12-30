import { contractLink } from "./api/contracts.mjs"

/** The API browser supplies the title and lede. The source keeps them for
 * offline topics, copy-as-Markdown and independent documentation checks. */
export default function apiNotes() {
  return (tree, file) => {
    if (!/[/\\]content[/\\]docs[/\\]api(?:[/\\][\w-]+)?\.mdx$/.test(file.path ?? "")) return
    const title = tree.children.findIndex((node) => node.tagName === "h1")
    if (title < 0) return
    const lede = tree.children.findIndex((node, i) => i > title && node.tagName === "p")
    if (lede >= 0) tree.children.splice(title, lede - title + 1)
    tree.children = tree.children.map((node) => {
      if (node.tagName !== "pre") return node
      const key = /^api-contract="([^"]+)"$/.exec(node.children[0]?.data?.meta ?? "")?.[1]
      if (!key) return node
      const { href, label } = contractLink(key)
      return {
        type: "element",
        tagName: "p",
        properties: {},
        children: [
          {
            type: "element",
            tagName: "a",
            properties: { href },
            children: [{ type: "text", value: label }],
          },
        ],
      }
    })
  }
}
