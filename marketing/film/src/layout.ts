/**
 * The two cuts. Each has a drawing grid (`frame`) and one world on it: the Mac,
 * the hub and the preview, in a row on the wide cut and a column on the tall one.
 * The Mac's window is drawn at `window` size and stands in the world at a
 * quarter of it, so the camera at `ZOOM` sees it at full size.
 */
export const ZOOM = 4

export interface Camera {
  readonly x: number
  readonly y: number
  readonly zoom: number
}
interface Station {
  /** Centre of the drawing. */
  readonly x: number
  readonly y: number
  /** Where its two lines of text start. */
  readonly label: { readonly x: number; readonly y: number }
}

export const wide = {
  id: "wide" as const,
  frame: { width: 960, height: 540 },
  output: { width: 1920, height: 1080 },
  window: { width: 768, height: 432 },
  mac: { x: 168, y: 234, label: { x: 72, y: 324 } } as Station,
  hub: { x: 468, y: 234, label: { x: 414, y: 324 } } as Station,
  preview: { x: 792, y: 234, label: { x: 696, y: 324 } } as Station,
  block: { width: 192, height: 108, columns: 6, rows: 3 },
  /** The preview that is serving when the new one starts. */
  old: { x: 792, y: 136, width: 192, height: 48 },
  /** The hub's sheet. */
  sheet: 108,
  /** Where the track leaves and meets each drawing. */
  track: [
    [280, 398],
    [562, 680],
  ] as readonly (readonly [from: number, to: number])[],
  stateOnOwnLine: false,
  camera: {
    editor: { x: 168, y: 234, zoom: 4.3 },
    code: { x: 192, y: 220.5, zoom: 6.5 },
    folder: { x: 168, y: 234, zoom: 3.9 },
    first: { x: 318, y: 258, zoom: 1.7 },
    second: { x: 642, y: 244, zoom: 1.7 },
    build: { x: 792, y: 234, zoom: 1.9 },
    whole: { x: 480, y: 258, zoom: 1.06 },
    status: { x: 168, y: 234, zoom: 4.3 },
    reply: { x: 168, y: 234, zoom: 4 },
  } satisfies Record<string, Camera>,
}

export type Layout = Omit<typeof wide, "id"> & { readonly id: "wide" | "tall" }

export const tall: Layout = {
  id: "tall",
  frame: { width: 400, height: 500 },
  output: { width: 1080, height: 1350 },
  window: { width: 368, height: 456 },
  mac: { x: 104, y: 81, label: { x: 188, y: 78 } },
  hub: { x: 104, y: 273, label: { x: 188, y: 270 } },
  preview: { x: 104, y: 428, label: { x: 188, y: 412 } },
  block: { width: 128, height: 96, columns: 4, rows: 3 },
  old: { x: 176, y: 516, width: 272, height: 48 },
  sheet: 88,
  track: [
    [148, 191],
    [327, 370],
  ],
  stateOnOwnLine: true,
  camera: {
    editor: { x: 104, y: 81, zoom: 4 },
    code: { x: 105, y: 78.5, zoom: 4.5 },
    folder: { x: 104, y: 81, zoom: 3.9 },
    first: { x: 176, y: 172, zoom: 1.35 },
    second: { x: 176, y: 358, zoom: 1.2 },
    build: { x: 176, y: 382, zoom: 1.3 },
    whole: { x: 176, y: 250, zoom: 1 },
    status: { x: 104, y: 81, zoom: 4 },
    reply: { x: 104, y: 81, zoom: 4.4 },
  },
}
