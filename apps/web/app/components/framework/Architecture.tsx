import styles from "./framework.module.css"

const layers = [
  { title: "Your clients", copy: "A web app, CopilotKit, Agent Workspace or curl." },
  {
    title: "Agent Protocol and AG-UI",
    copy: "Threads and runs for any client. Live events for a chat in the browser.",
  },
  {
    title: "B4",
    copy: "Routes, tools, approvals, sandbox, memory and storage.",
    own: true,
  },
  { title: "LangGraph.js and the model", copy: "The graph runs here, on the model you choose." },
] as const

export function Architecture() {
  return (
    <section data-ui="section" aria-labelledby="architecture-title">
      <div data-ui="container">
        <div data-ui="section-heading">
          <h2 id="architecture-title">Where it sits.</h2>
          <p>LangGraph.js runs the graph. B4 adds the conventions around it.</p>
        </div>
        <ol className={styles.layers}>
          {layers.map((layer) => (
            <li key={layer.title} {...("own" in layer ? { "data-own": "" } : {})}>
              <h3>{layer.title}</h3>
              <p>{layer.copy}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
