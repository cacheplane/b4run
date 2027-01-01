import type { Navlog } from "./navlog.js"

const HEADER = [
  "From",
  "To",
  "Segment",
  "MH",
  "GS",
  "Dist (nm)",
  "ETE (min)",
  "Fuel (gal)",
  "Fuel left (gal)",
]

/** The navlog as the markdown table computeNavlog saves, written from the computed values. */
export function navlogReport(navlog: Navlog): string {
  const { totals } = navlog
  const row = (cells: readonly (string | number)[]): string => `| ${cells.join(" | ")} |`
  return [
    `# ${navlog.waypoints.map((waypoint) => waypoint.id).join(" to ")}`,
    "",
    `${navlog.aircraft.tailNumber}, ${navlog.altitudeFt} ft, departing ${navlog.departureTimeUtc}.`,
    "",
    row(HEADER),
    row(HEADER.map(() => "---")),
    ...navlog.legs.map((leg) =>
      row([
        leg.from,
        leg.to,
        leg.segment,
        leg.magneticHeading,
        leg.groundspeedKt,
        leg.distanceNm,
        leg.eteMin,
        leg.fuelGal,
        leg.fuelRemainingGal,
      ]),
    ),
    "",
    `Totals: ${totals.distanceNm} nm, ${totals.eteMin} min, ${totals.fuelGal} gal burned, ${totals.fuelRemainingGal} gal at landing, ${totals.reserveMin} min reserve.`,
    "",
  ].join("\n")
}

/** Where the report is saved. Identifiers become a path, so only letters and digits get through. */
export function reportPath(navlog: Navlog): string {
  const safe = (id: string | undefined): string => (id ?? "").replace(/[^A-Za-z0-9]/g, "")
  return `reports/${safe(navlog.waypoints[0]?.id)}-${safe(navlog.waypoints.at(-1)?.id)}.md`
}
