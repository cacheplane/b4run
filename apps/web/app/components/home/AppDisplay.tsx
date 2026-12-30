import { PhoneScreen } from "../phone/PhoneScreen"
import { type PhoneMedia, phoneMedia } from "../phone/phone-clips"
import { AppWindow } from "./AppWindow"
import styles from "./home.module.css"

/**
 * The app under the headline: the Mac window, and below 768px, where the window would
 * be down to one column, the iPhone app. Both are in the page and CSS shows one, so the
 * first paint is right and needs no JavaScript. The one that is `display: none` never
 * comes into view, so it neither plays nor loads. Without a recording or a screenshot
 * of the iPhone app, the window stays at every width.
 */
export function AppDisplay({
  phone = phoneMedia("follow"),
}: {
  readonly phone?: PhoneMedia | null
}) {
  if (!phone) return <AppWindow live />
  return (
    <>
      <div className={styles.onMac} data-display="mac">
        <AppWindow live />
      </div>
      <div className={styles.onPhone} data-display="phone">
        <PhoneScreen media={phone} surface="home" hero />
      </div>
    </>
  )
}
