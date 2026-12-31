import { expect, it } from "vitest"
import { entryHref, lookupApi, segment, symbolHref, validateHrefs } from "../../../../lib/api/model"
import { registry } from "../../../../scripts/api-reference/registry.mjs"

it("encodes each path component before joining it", () => {
  expect(symbolHref("@b4run/sdk", "agent")).toBe("/docs/api/sdk/agent")
  expect(symbolHref("@b4run/sdk/testing", "scenarios")).toBe("/docs/api/sdk/~/testing/scenarios")
  expect(entryHref("@b4run/ag-ui/angular/events")).toBe("/docs/api/ag-ui/~/angular__events")
  expect(segment("a_é")).toBe("a_5f_c3_a9")
  expect(() => validateHrefs(["/Foo", "/foo"])).toThrow(/collision/)
  for (const part of ["..", "%2f", "_GG", "unknown"])
    expect(lookupApi(["sdk", part], [])).toBeNull()
})

it("separates public runtime entries from internal and catalog artifacts", async () => {
  const { entries } = await registry()
  expect(entries.some((e) => e.importPath === "@b4run/sdk/agent-protocol")).toBe(true)
  expect(
    entries.every((e) => !e.importPath.includes("/internal/") && !e.importPath.endsWith(".css")),
  ).toBe(true)
  for (const entry of entries)
    expect(lookupApi(entry.href.split("/").slice(3), entries)).toEqual(entry)
})
