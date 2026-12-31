import { readFileSync } from "node:fs"
import { join } from "node:path"
import { compile } from "@mdx-js/mdx"
import matter from "gray-matter"
import { describe, expect, it } from "vitest"
import { webContentRoot } from "../../../../lib/content-root"
import { loadPostsFromDir } from "../post-index"
import { leadFigureFor } from "./lead-figures"

interface MdxNode {
  readonly name?: string | null
  readonly attributes?: readonly {
    readonly name?: string
    readonly value?: string | { readonly value: string } | null
  }[]
  readonly children?: readonly MdxNode[]
}

/** The `number` of every `<Figure>` in a post, read from its parsed MDX. */
async function figureNumbers(source: string): Promise<string[]> {
  const numbers: string[] = []
  const visit = (node: MdxNode) => {
    if (node.name === "Figure") {
      const value = node.attributes?.find(({ name }) => name === "number")?.value
      const text = typeof value === "object" ? value?.value : value
      numbers.push((text ?? "").replace(/["'`\s]/g, ""))
    }
    for (const child of node.children ?? []) visit(child)
  }
  await compile(source, { remarkPlugins: [() => (tree: unknown) => visit(tree as MdxNode)] })
  return numbers
}

const repeated = (numbers: readonly string[]) =>
  numbers.filter((number, index) => numbers.indexOf(number) !== index)

describe("figure numbers in a post's MDX", () => {
  it("reads both ways of writing a number, and no example in code", async () => {
    const source = [
      '<Figure caption="a > b" number={1}>One</Figure>',
      '<Figure number="2" caption="Two.">Two</Figure>',
      '```mdx\n<Figure number="2" caption="Example." />\n```',
      '<div><Figure number={"1"} caption="Again.">Three</Figure></div>',
    ].join("\n\n")
    const numbers = await figureNumbers(source)
    expect(numbers).toEqual(["1", "2", "1"])
    expect(repeated(numbers)).toEqual(["1"])
  })
})

describe("every post", () => {
  const dir = join(webContentRoot(), "blog")
  const posts = loadPostsFromDir(dir, { includeDrafts: true })

  it("is scanned", () => {
    expect(posts.length).toBeGreaterThan(0)
  })

  it.each(posts.map((post) => [post.slug, post] as const))(
    "%s numbers each figure once and names a registered lead figure",
    async (_slug, post) => {
      const { content } = matter(readFileSync(join(dir, post.sourceFile), "utf8"))
      const numbers = await figureNumbers(content)
      expect(numbers).not.toContain("")
      expect(repeated(numbers)).toEqual([])
      expect(() => leadFigureFor(post)).not.toThrow()
    },
  )
})

describe("leadFigureFor", () => {
  it("is nothing for a post without one, and throws for an unknown key", () => {
    expect(leadFigureFor({ slug: "a-post" })).toBeUndefined()
    expect(() => leadFigureFor({ slug: "a-post", leadFigure: "nope" })).toThrow(
      'Post a-post names an unregistered leadFigure "nope"',
    )
  })
})
