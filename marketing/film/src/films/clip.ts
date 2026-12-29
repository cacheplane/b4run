/**
 * The two cuts of a short clip on the framework page: 16:10, and 4:5 for a phone
 * held upright. `frame` is the drawing grid; a unit is about a pixel on the page.
 */
export interface Clip {
  readonly id: "wide" | "tall"
  readonly frame: { readonly width: number; readonly height: number }
  readonly output: { readonly width: number; readonly height: number }
}

export const clips: readonly Clip[] = [
  { id: "wide", frame: { width: 640, height: 400 }, output: { width: 1600, height: 1000 } },
  { id: "tall", frame: { width: 400, height: 500 }, output: { width: 1000, height: 1250 } },
]
