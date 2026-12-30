/**
 * The seven files the home page lists for the hello agent: what `npm create b4-app`
 * scaffolds, plus four files you can add to it. Each is a real file (`origin`);
 * tour-stops.test.ts pins the text.
 */
export type TourStopId = "index" | "greet" | "plan" | "memory" | "skill" | "subagent" | "eval"

export interface TourStop {
  readonly id: TourStopId
  /** Path under TOUR_ROOT. */
  readonly file: string
  readonly language: "typescript" | "markdown"
  /** The file itself, relative to the repository root. */
  readonly origin: string
}

export const TOUR_ROOT = "src/app/hello/"
const TEMPLATE = "packages/devkit/templates/app-basic/src/app/hello/"
const FIXTURES = "apps/web/app/components/homepage/tour/fixtures/hello/"

export const tourStops: readonly TourStop[] = [
  {
    id: "index",
    file: "index.ts",
    language: "typescript",
    origin: `${TEMPLATE}index.ts`,
  },
  {
    id: "greet",
    file: "tools/greet.ts",
    language: "typescript",
    origin: `${TEMPLATE}tools/greet.ts`,
  },
  {
    id: "plan",
    file: "plan.md",
    language: "markdown",
    origin: `${FIXTURES}plan.md`,
  },
  {
    id: "memory",
    file: "memory.ts",
    language: "typescript",
    origin: `${FIXTURES}memory.ts`,
  },
  {
    id: "skill",
    file: "skills/greetings/SKILL.md",
    language: "markdown",
    origin: `${FIXTURES}skills/greetings/SKILL.md`,
  },
  {
    id: "subagent",
    file: "subagents/translator/index.ts",
    language: "typescript",
    origin: `${FIXTURES}subagents/translator/index.ts`,
  },
  {
    id: "eval",
    file: "evals/smoke.eval.ts",
    language: "typescript",
    // The scaffold drops the .template suffix when it copies the file.
    origin: `${TEMPLATE}evals/smoke.eval.ts.template`,
  },
]
