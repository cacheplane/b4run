import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import { breakable } from "./breakable"

const html = (label: string) => renderToStaticMarkup(breakable(label))

it("wraps a long identifier before a camelCase hump or after a separator", () => {
  expect(html("createPostgresPermissionsStore()")).toBe(
    "<span>create<wbr/>Postgres<wbr/>Permissions<wbr/>Store()</span>",
  )
})

it("keeps shorter words whole, as one flex item", () => {
  expect(html("Workspace profile (/AGENTS.md)")).toBe(
    '<span>Workspace profile <span class="whitespace-nowrap">(/AGENTS.md)</span></span>',
  )
  expect(html("Deploy to LangSmith")).toBe("<span>Deploy to LangSmith</span>")
  expect(html("Next steps")).toBe("Next steps")
})
