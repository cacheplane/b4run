import Image from "next/image"
import { PhoneFrame } from "./PhoneFrame"
import { type PhoneShotId, phoneShots } from "./phone-shots"
import styles from "./phone-shots.module.css"

/**
 * Screenshots of the iPhone app, side by side. On a phone the row scrolls
 * sideways. Shows only the ones that are published, and nothing if none are.
 */
export function PhoneShots({
  ids,
  shots = phoneShots(ids),
}: {
  readonly ids: readonly PhoneShotId[]
  readonly shots?: ReturnType<typeof phoneShots>
}) {
  if (shots.length === 0) return null
  const figures = shots.map(({ id, src, alt, caption, width, height }) => (
    <figure key={id} className={styles.phone}>
      <PhoneFrame>
        <Image src={src} alt={alt} width={width} height={height} sizes="240px" />
      </PhoneFrame>
      <figcaption>{caption}</figcaption>
    </figure>
  ))
  if (shots.length === 1) return <div className={styles.row}>{figures}</div>
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users scroll this named region
    <section className={styles.row} aria-label="iPhone app screenshots" tabIndex={0}>
      {figures}
    </section>
  )
}
