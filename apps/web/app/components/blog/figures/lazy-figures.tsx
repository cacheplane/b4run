"use client"

/*
 * Client figures, loaded only by the post that shows them.
 *
 * Next puts every client component a route can reach in that route's bundle, so
 * a static import would send each post every other post's figures. A `dynamic()`
 * import made here, in a client module, is its own chunk, and the server still
 * renders the figure's opening state.
 *
 * Import a post's figures from its folder's `index.ts`, so they share one chunk,
 * and write the `import()` inside each `dynamic()` call: Next reads it there to
 * send the figure's styles and script with the page.
 *
 * Export each by name (the server cannot read inside an object exported from a
 * client module), then add it to `blog-mdx-components.tsx` or `lead-figures.tsx`.
 */
import dynamic from "next/dynamic"

export const ToolStepEndings = dynamic(() =>
  import("./release-0-15").then((m) => m.ToolStepEndings),
)
