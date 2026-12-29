import "server-only"
import { highlightCode } from "../highlight"
import { tourSources } from "../tour/tour-sources"
import { routeShapes, SHAPE_PATH, type ShapeId, TOOL_PATH } from "./route-shapes"
import { shapeSources } from "./shape-sources"

/** The scaffold's tools/greet.ts, which route-shapes.test.ts matches to the agent fixture's. */
export async function prepareShapeTool(): Promise<readonly string[]> {
  return (await highlightCode(tourSources.greet, "typescript", TOOL_PATH, "")).lines
}

/** Each shape's index.ts, highlighted on the server: one HTML string per line. */
export async function prepareRouteShapes(): Promise<Readonly<Record<ShapeId, readonly string[]>>> {
  const entries = await Promise.all(
    routeShapes.map(async (shape) => {
      const code = await highlightCode(shapeSources[shape.id], "typescript", SHAPE_PATH, "")
      return [shape.id, code.lines] as const
    }),
  )
  return Object.fromEntries(entries) as Record<ShapeId, readonly string[]>
}
