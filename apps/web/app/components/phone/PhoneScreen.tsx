import Image from "next/image"
import type { SignalSurface } from "../../lib/analytics/events"
import { ClipFilm } from "../framework/ClipFilm"
import { PHONE_CLIP_SIZE, PHONE_CLIPS, type PhoneMedia } from "./phone-clips"
import styles from "./phone-screen.module.css"

/** The real iPhone app at phone size, moving if there is a recording. No drawn device. */
export function PhoneScreen({
  media,
  surface,
  hero = false,
}: {
  readonly media: PhoneMedia
  /** The page a play is reported from. */
  readonly surface: SignalSurface
  /** The one under the page's headline: a little larger, with a name of its own. */
  readonly hero?: boolean
}) {
  if (media.kind === "shot") {
    const { src, alt, width, height } = media.shot
    return (
      <div className={styles.phone} {...(hero ? { "data-hero": "" } : {})}>
        <Image
          className={styles.shot}
          src={src}
          alt={alt}
          width={width}
          height={height}
          sizes="(max-width: 767px) 280px, 300px"
        />
      </div>
    )
  }
  const { alt, label } = PHONE_CLIPS[media.id]
  return (
    <div className={styles.phone} data-film="" {...(hero ? { "data-hero": "" } : {})}>
      <ClipFilm
        name={hero ? "iphone-hero" : `iphone-${media.id}`}
        label={hero ? "iPhone app" : label}
        alt={alt}
        file={media.file}
        size={PHONE_CLIP_SIZE}
        surface={surface}
        className={styles.film}
      />
    </div>
  )
}
