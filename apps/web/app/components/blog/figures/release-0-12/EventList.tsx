import styles from "./release-0-12.module.css"
import type { ShownEvent } from "./scenario"

/** Recorded events, one a line. A streamed row of one type says how many it was. */
export function EventList({ events }: { readonly events: readonly ShownEvent[] }) {
  return (
    <ol className={styles.events}>
      {events.map(({ type, count, detail }, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed recording, and events repeat.
        <li key={index}>
          <b>{type}</b>
          {count > 1 && ` ×${count}`} <span>{detail}</span>
        </li>
      ))}
    </ol>
  )
}
