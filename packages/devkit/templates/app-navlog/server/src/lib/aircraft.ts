/** What the navlog needs to know about the airplane. */
export interface Aircraft {
  readonly tailNumber: string
  readonly cruiseRpm: number
  readonly usableFuelGal: number
}

/** Long range tanks, the most a 172N carries: `workspace/poh/weights-and-fuel.md`. */
export const MAX_USABLE_FUEL_GAL = 50
/** A 172N has four seats. */
export const SEATS = 4

/**
 * The demo aircraft, for whatever the pilot did not say. The same values the
 * model reads in `workspace/aircraft/c172n.md` (test/corpus-sync.test.ts keeps
 * the two equal), held here so code fills them in and the model never has to
 * copy them.
 */
export const BASELINE_AIRCRAFT: Aircraft = {
  tailNumber: "N734ST",
  cruiseRpm: 2400,
  usableFuelGal: MAX_USABLE_FUEL_GAL,
}
