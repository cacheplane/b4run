import demo from "../demo.module.css"
import { type ShapeId, shapeLinks } from "./route-shapes"
import { ShapeSwitcher } from "./ShapeSwitcher"

/**
 * "You keep the graph": the hello route written in each of the four shapes a
 * route can export. The switcher is the island; the server renders it with the
 * agent shape showing and every other shape in the DOM.
 */
export function RouteShapes({
  code,
  tool,
}: {
  readonly code: Readonly<Record<ShapeId, readonly string[]>>
  readonly tool: readonly string[]
}) {
  return (
    <section id="route-shapes" data-ui="section" aria-labelledby="route-shapes-title">
      <div data-ui="container">
        <div data-ui="section-heading">
          <h2 id="route-shapes-title">Pick the shape per route.</h2>
          <p>
            A route’s index.ts exports one of four shapes. Let the model drive with an agent, or
            write the steps yourself as a workflow, a LangGraph graph or a chain.
          </p>
        </div>
        <ShapeSwitcher code={code} tool={tool} />
        <p className={demo.links}>
          {shapeLinks.map((link) => (
            <a key={link.href} data-ui="text-link" href={link.href}>
              {link.label}
            </a>
          ))}
        </p>
      </div>
    </section>
  )
}
