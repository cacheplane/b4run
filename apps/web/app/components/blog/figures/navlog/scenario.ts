import recording from "./shown.json"

/*
 * Everything the navlog post's figures say. The figures' own words are written
 * here; routes, numbers, calls, files and verdicts are read from shown.json, the
 * part of capture.json the figures need. Do not retype one here.
 */

/** Who decides what a step shows. */
export type Decider = "model" | "code" | "person"

interface PlanStep {
  readonly title: string
  readonly decider: Decider
  /** What was decided, and by whom. */
  readonly says: string
  /** `highlight` for the step to notice, `ok` for the plan that was approved. */
  readonly tone?: "highlight" | "ok"
  readonly fields: readonly { readonly label: string; readonly value: string }[]
}

const { lookups, task, navlog, brief, filing } = recording

/** "1400Z": the clock part of an ISO instant, as a pilot writes it. */
const zulu = (iso: string) => `${iso.slice(11, 13)}${iso.slice(14, 16)}Z`
const route = navlog.route.join(" to ")
const { aircraft } = navlog
const numberFor = (label: string) => {
  const found = brief.numbers.find((item) => item.label.startsWith(label))
  return found ? [found.value, found.unit].filter(Boolean).join(" ") : ""
}
const filed = filing.filed[0]

/** One scripted plan, then its filing, in the order it ran. */
export const PLAN_STEPS: readonly PlanStep[] = [
  {
    title: "Look up the airports",
    decider: "model",
    says: "The model chose what to look up",
    fields: [
      {
        label: "The model called",
        value: lookups.map(({ id }) => `lookupAirport(${id})`).join(", "),
      },
      ...lookups.map(({ id, name, elevationFt }) => ({
        label: `${id} came back as`,
        value: `${name}, ${elevationFt} ft`,
      })),
    ],
  },
  {
    title: "Ask the performance subagent",
    decider: "model",
    says: "The model chose to ask, and a model answered",
    fields: [
      { label: "The model asked", value: task.input },
      { label: "The subagent wrote", value: task.result },
    ],
  },
  {
    title: "Compute the navlog",
    decider: "code",
    says: "Code computed the navlog's numbers",
    tone: "highlight",
    fields: [
      {
        label: "The model sent",
        value: `${route}, ${navlog.altitudeFt} ft, ${zulu(navlog.departureTimeUtc)}, ${aircraft.cruiseRpm} RPM, ${aircraft.usableFuelGal} gal usable`,
      },
      { label: "Distance", value: `${navlog.distanceNm} nm` },
      { label: "Time", value: `${navlog.eteMin} min` },
      { label: "Fuel burned", value: `${navlog.fuelGal} gal` },
      { label: "Fuel in reserve", value: `${navlog.reserveMin} min` },
      { label: "Lowest call the floor's rules allow", value: navlog.floor },
    ],
  },
  {
    title: "Write the brief",
    decider: "model",
    says: "The model made a call and wrote it up",
    fields: [
      { label: "Its call", value: `${brief.level}: ${brief.reason}` },
      { label: "Fuel burned, as it wrote it", value: numberFor("Fuel burned") },
      { label: "Reserve, as it wrote it", value: numberFor("Reserve") },
    ],
  },
  {
    title: "Ask to file the plan",
    decider: "person",
    says: "Waiting for a person",
    fields: [
      {
        label: "The model called",
        value: `${filing.waitsOn}(${filing.flightPlan.item7}, ${filing.flightPlan.item13}, ${filing.flightPlan.item16})`,
      },
      {
        label: "Files in flight-plans/",
        value: filing.filedWhileWaiting.length === 0 ? "None" : filing.filedWhileWaiting.join(", "),
      },
    ],
  },
  {
    title: "File the plan",
    decider: "person",
    says: "A person approved it once",
    tone: "ok",
    fields: [
      { label: "Files in flight-plans/", value: filed?.name ?? "" },
      { label: "What it says", value: filed?.content.trim() ?? "" },
      { label: "The tool returned", value: filing.result },
    ],
  },
]

/** The navlog: the model sent a route, and code returned the fuel. */
export const OPENING_STEP = 2

export const PLAN_COPY = {
  steps: "One flight, start to finish",
  recorded: "What was recorded",
  deciders: { model: "Model", code: "Code", person: "Person" },
} as const

const { clear, gusts, stratus, careful } = recording.cases

/** One scripted call against each recorded forecast. */
export const VERDICTS = [
  {
    id: "stratus",
    label: "IFR at arrival",
    ...stratus,
    summary: `${stratus.arrival.airport} is ${stratus.arrival.categoryNow} now and forecast ${stratus.arrival.categoryAtTime} when the flight arrives. Code raises the ${stratus.model.level} to ${stratus.shown.level}.`,
  },
  {
    id: "gusts",
    label: "Gusts at arrival",
    ...gusts,
    summary: `The forecast has gusts of ${gusts.arrival.gustKt} kt at ${gusts.arrival.airport}. Code raises the ${gusts.model.level} to ${gusts.shown.level}.`,
  },
  {
    id: "clear",
    label: "Clear",
    ...clear,
    summary: `None of the floor's rules objected, so the model's ${clear.model.level} stands.`,
  },
  {
    id: "careful",
    label: "Clear, model says NO-GO",
    ...careful,
    summary: `The floor is ${careful.floor.level}, and the model's ${careful.model.level} still stands. Code never lowers a call.`,
  },
] as const

export type VerdictId = (typeof VERDICTS)[number]["id"]

export const OPENING_VERDICT: VerdictId = "stratus"

export const VERDICT_COPY = {
  question: "Which case? The weather is made up.",
  model: "The model's call",
  floor: "The floor code computed",
  shown: "What the pilot sees",
  now: "now",
  arrival: "at arrival",
  reasons: "Reasons",
  noReasons: "None",
  /** The line the app shows under a raised call. */
  agentSaid: (level: string) => `The agent said ${level}:`,
} as const

export const arrivalTime = ({ arrival }: (typeof VERDICTS)[number]) => zulu(arrival.atUtc)
