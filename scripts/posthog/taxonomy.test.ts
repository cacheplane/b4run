import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { DASHBOARD_CONTRACT, EVENT_CONTRACT } from "./contract.ts"
import { DashboardLocal, InsightLocal } from "./schema.ts"

const root = dirname(fileURLToPath(import.meta.url))

function load<T>(dir: string, parse: (json: unknown) => T): Array<{ file: string; data: T }> {
  return readdirSync(join(root, dir))
    .filter((file) => file.endsWith(".json"))
    .map((file) => ({
      file: `${dir}/${file}`,
      data: parse(JSON.parse(readFileSync(join(root, dir, file), "utf8"))),
    }))
}

const insights = load("insights", (json) => InsightLocal.parse(json))
const dashboards = load("dashboards", (json) => DashboardLocal.parse(json))

describe("insight and dashboard definitions", () => {
  it("retains specialized dashboards alongside the two shared website dashboards", () => {
    const boards = new Map(dashboards.map(({ data }) => [data.slug, data]))
    expect(boards.size).toBe(5)
    expect(new Set(insights.map(({ data }) => data.slug)).size).toBe(29)
    for (const [slug, id, count] of [
      ["cli-usage-and-activation", 2254717, 4],
      ["site-and-docs-engagement", 2254718, 7],
      ["data-quality", 2576145, 6],
      ["website-overview", null, 6],
      ["website-health", null, 6],
    ] as const) {
      const board = boards.get(slug)
      if (id !== null) expect(board?.posthog_id, slug).toBe(id)
      expect(new Set(board?.tiles.map((tile) => tile.insight)).size, slug).toBe(count)
    }
  })

  it("keeps automatic SDK signals out of live event sampling", () => {
    for (const name of ["$web_vitals", "$pageleave"]) {
      expect(DASHBOARD_CONTRACT[name]).toBeDefined()
      expect(EVENT_CONTRACT[name]).toBeUndefined()
    }
    expect(DASHBOARD_CONTRACT.$pageview?.allowedBreakdowns).toContain("$referring_domain")
  })

  it("uses matching production samples for every charted percentile", () => {
    for (const metric of ["LCP", "INP", "CLS"]) {
      const key = `$web_vitals_${metric}_value`
      const selector = {
        event: "$web_vitals",
        traffic: "production",
        properties: [{ key, operator: "is_set" }],
      }
      const chart = insights.find(({ data }) => data.slug === `health-${metric.toLowerCase()}`)
      const samples = insights.find(({ data }) => data.slug === "health-samples")
      expect(chart?.data.events).toMatchObject([{ ...selector, math: "p75", math_property: key }])
      expect(samples?.data.events).toContainEqual(
        expect.objectContaining({ ...selector, math: "total" }),
      )
    }
  })

  it("names the file after the slug", () => {
    for (const { file, data } of [...insights, ...dashboards]) {
      expect(file).toMatch(new RegExp(`/${data.slug}\\.json$`))
    }
  })

  it("only references events in the contract", () => {
    for (const { file, data } of insights) {
      const names = [...(data.events ?? []), ...(data.steps ?? [])].map((e) => e.event)
      expect(names.length, file).toBeGreaterThan(0)
      for (const name of names) expect(Object.keys(DASHBOARD_CONTRACT), file).toContain(name)
    }
  })

  it("breaks down only by properties allowed for every event in the insight", () => {
    for (const { file, data } of insights) {
      if (data.breakdown === undefined) continue
      for (const { event } of data.events ?? []) {
        expect(DASHBOARD_CONTRACT[event]?.allowedBreakdowns, `${file} ${event}`).toContain(
          data.breakdown,
        )
      }
    }
  })

  it("gives every insight a description and a posthog_id that is null or a positive integer", () => {
    for (const { file, data } of [...insights, ...dashboards]) {
      expect(data.description, file).toBeTruthy()
      const id = data.posthog_id
      expect(id === null || (Number.isInteger(id) && id > 0), file).toBe(true)
    }
  })

  it("has an insight file for every dashboard tile", () => {
    const slugs = new Set(insights.map(({ data }) => data.slug))
    for (const { data } of dashboards) {
      for (const tile of data.tiles) expect(slugs, tile.insight).toContain(tile.insight)
    }
  })
})
