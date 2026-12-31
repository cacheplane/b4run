import { Visual } from "./app-parts"
import v from "./visuals.module.css"

/* From b4app's Hub/Cargo.toml (the three crates, their libraries and
   `unsafe_code = "forbid"`), each crate's own notes and Hub/API.md. */
const CRATES = [
  { name: "b4hub", does: "The service: JSON over HTTP and a WebSocket link, on axum and tokio" },
  { name: "b4hub-db", does: "Queries and migrations for PostgreSQL, on sqlx" },
  { name: "b4hub-core", does: "The shared types and wire formats. No I/O" },
] as const

export const HUB_ARCHITECTURE_LABEL = `A diagram of how the hub is built. Under the Rust logo, the hub is three Rust crates with unsafe code forbidden. ${CRATES.map(
  ({ name, does }) => `${name}: ${does}.`,
).join(" ")} Below them is PostgreSQL, where the hub keeps its data.`

/* The Rust mark's source is in `public/marks/SOURCES.md`, PostgreSQL's in `public/logos`. */
function Mark({ src }: { readonly src: string }) {
  return <span className={v.mark} style={{ maskImage: `url("${src}")` }} />
}

/** The hub's three crates under the Rust mark, and the database under them. */
export function HubArchitecture() {
  return (
    <Visual label={HUB_ARCHITECTURE_LABEL}>
      <div className={v.hub}>
        <div className={v.built}>
          <div className={v.builtHead}>
            <Mark src="/marks/rust.svg" />
            <span className={v.placeName}>Rust</span>
            <span className={v.muted}>Three crates. Unsafe code is forbidden</span>
          </div>
          {CRATES.map(({ name, does }) => (
            <div key={name} className={v.crate}>
              <code>{name}</code>
              <span className={v.muted}>{does}</span>
            </div>
          ))}
        </div>
        <div className={v.builtHead} data-alone>
          <Mark src="/logos/postgres.svg" />
          <span className={v.placeName}>PostgreSQL</span>
          <span className={v.muted}>Where the hub keeps its data</span>
        </div>
      </div>
    </Visual>
  )
}
