import type { ReactNode } from "react"
import styles from "./phone-frame.module.css"

/** A current iPhone around a real screen: metal edge, dark band, side buttons. Draws nothing over it. */
export function PhoneFrame({ children }: { readonly children: ReactNode }) {
  return (
    <div className={styles.device} data-phone-frame="">
      <div className={styles.body}>
        {["action", "volume-up", "volume-down", "power"].map((name) => (
          <span key={name} data-button={name} aria-hidden="true" />
        ))}
        <div className={styles.band}>{children}</div>
      </div>
    </div>
  )
}
