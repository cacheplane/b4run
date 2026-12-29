import { z } from "zod"
import { WEB_VITAL_KEYS } from "./contract.js"
import { trafficModes } from "./traffic.js"

const slug = z.string().regex(/^[a-z0-9-]+$/, "slug must be lowercase kebab-case")

export const DashboardLocal = z.object({
  slug,
  posthog_id: z.number().nullable(),
  name: z.string().min(1),
  description: z.string(),
  tags: z.array(z.string()).default([]),
  tiles: z.array(z.object({ insight: z.string() })),
})
export type DashboardLocal = z.infer<typeof DashboardLocal>

const property = z
  .object({
    key: z.string(),
    value: z.union([z.string(), z.number(), z.boolean()]).optional(),
    operator: z.enum(["exact", "is_not", "icontains", "is_set", "is_not_set"]).default("exact"),
  })
  .refine(
    (p) => p.operator === "is_set" || p.operator === "is_not_set" || p.value !== undefined,
    "comparison filters require a value",
  )

const series = z
  .object({
    event: z.string(),
    name: z.string().optional(),
    math: z.enum(["total", "dau", "unique_session", "p75"]).optional(),
    math_property: z.enum(WEB_VITAL_KEYS).optional(),
    traffic: z.enum(trafficModes).optional(),
    properties: z.array(property).optional(),
  })
  .refine(
    (s) =>
      s.math === "p75"
        ? s.event === "$web_vitals" && s.math_property !== undefined
        : s.math_property === undefined,
    { message: "Only p75 on $web_vitals takes a required Web Vitals metric" },
  )
  .refine(
    (s) =>
      s.event !== "$web_vitals" ||
      (s.properties ?? []).every(
        (p) =>
          p.operator === "is_set" &&
          WEB_VITAL_KEYS.some((key) => key === p.key) &&
          (!s.math_property || p.key === s.math_property),
      ),
    { message: "Web Vitals filters must check for the selected metric with is_set" },
  )

export const InsightLocal = z
  .object({
    slug,
    posthog_id: z.number().nullable(),
    kind: z.enum(["trends", "funnel"]),
    name: z.string().min(1),
    description: z.string().optional(),
    // trends-specific
    events: z.array(series).optional(),
    automation_percentage: z.boolean().optional(),
    breakdown: z.string().optional(),
    breakdown_limit: z.number().int().positive().optional(),
    interval: z.enum(["minute", "hour", "day", "week", "month"]).default("day"),
    // funnel-specific
    window_minutes: z.number().int().positive().optional(),
    steps: z.array(z.object({ event: z.string(), name: z.string().optional() })).optional(),
    date_from: z.string().default("-30d"),
  })
  .refine((v) => (v.kind === "funnel" ? Array.isArray(v.steps) && v.steps.length > 0 : true), {
    message: "funnel insights require non-empty steps",
    path: ["steps"],
  })
  .refine(
    (v) =>
      !v.automation_percentage ||
      (v.kind === "trends" &&
        v.events?.length === 2 &&
        v.events[0]?.traffic === "suspected" &&
        v.events[1]?.traffic === "raw" &&
        v.events.every((s) => s.event === "$pageview" && (s.math ?? "total") === "total")),
    {
      message: "automation percentage requires suspected then raw pageview totals",
      path: ["events"],
    },
  )
export type InsightLocal = z.infer<typeof InsightLocal>
