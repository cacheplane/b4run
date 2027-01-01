import type { observe } from "./observe"

type Recorded = Awaited<ReturnType<typeof observe>>

/** The part of the recording the figures show, so readers don't download the rest. */
export function toShown({ turn, filing, cases }: Recorded) {
  const args = <T>(name: string) => turn.toolCalls.find((call) => call.name === name)?.args as T
  const results = (name: string) => turn.toolResults.filter((result) => result.name === name)
  const navlog = args<{
    altitudeFt: number
    aircraft: { tailNumber: string; cruiseRpm: number; usableFuelGal: number }
    waypoints: { id: string }[]
  }>("computeNavlog")
  // The model sent the pilot's words; the tool's result has the exact time.
  const computed = JSON.parse(String(results("computeNavlog")[0]?.content)) as {
    departureTimeUtc: string
  }
  const answer = JSON.parse(turn.finalMessage) as {
    ui: {
      KeyNumbers?: { props: { items: { label: string; value: string; unit: string | null }[] } }
    }[]
  }
  return {
    lookups: results("lookupAirport").map(({ content }) => {
      const { id, name, elevationFt } = JSON.parse(String(content)) as {
        id: string
        name: string
        elevationFt: number
      }
      return { id, name, elevationFt }
    }),
    task: {
      ...args<{ subagent: string; input: string }>("task"),
      result: String(results("task")[0]?.content),
    },
    navlog: {
      route: navlog.waypoints.map(({ id }) => id),
      altitudeFt: navlog.altitudeFt,
      departureTimeUtc: computed.departureTimeUtc,
      aircraft: navlog.aircraft,
      ...cases.clear.totals,
      floor: cases.clear.floor.level,
    },
    brief: {
      ...cases.clear.model,
      numbers: answer.ui.find(({ KeyNumbers }) => KeyNumbers)?.KeyNumbers?.props.items ?? [],
    },
    filing: {
      waitsOn: filing.waitsOn,
      asked: filing.asked,
      filedWhileWaiting: filing.filedWhileWaiting,
      result: String(filing.toolResults[0]?.content),
      filed: filing.filed,
    },
    cases: Object.fromEntries(
      Object.entries(cases).map(([id, { model, floor, airports, shown }]) => {
        const { id: airport, atUtc, categoryNow, categoryAtTime, gustKt } = airports[1] ?? {}
        return [
          id,
          { model, floor, arrival: { airport, atUtc, categoryNow, categoryAtTime, gustKt }, shown },
        ]
      }),
    ),
  }
}
