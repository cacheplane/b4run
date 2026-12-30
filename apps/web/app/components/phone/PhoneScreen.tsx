import Image, { getImageProps } from "next/image"
import type { SignalSurface } from "../../lib/analytics/events"
import { PhonePicture } from "../framework/PhonePicture"
import { PhoneFilm } from "./PhoneFilm"
import { PhoneFrame } from "./PhoneFrame"
import { PHONE_CLIP_SIZE, PHONE_CLIPS, type PhoneMedia } from "./phone-clips"
import styles from "./phone-screen.module.css"

/** The real iPhone app in an iPhone, moving if there is a recording. */
export function PhoneScreen({
  media,
  surface,
  hero = false,
}: {
  readonly media: PhoneMedia
  /** The page a play is reported from. */
  readonly surface: SignalSurface
  /**
   * The one under the page's headline, which only phones show: a little larger, with a
   * name of its own, and loaded at once there and never on a larger screen.
   */
  readonly hero?: boolean
}) {
  if (media.kind === "shot") {
    const { src, alt, width, height } = media.shot
    const image = { src, alt, width, height, sizes: "(max-width: 767px) 280px, 300px" }
    return (
      <div className={styles.phone} {...(hero ? { "data-hero": "" } : {})}>
        <PhoneFrame>
          {hero ? (
            <PhonePicture>
              {/* biome-ignore lint/performance/noImgElement: next/image has no <picture>; getImageProps still sizes it. */}
              <img {...getImageProps({ ...image, loading: "eager" }).props} alt={alt} />
            </PhonePicture>
          ) : (
            <Image {...image} alt={alt} />
          )}
        </PhoneFrame>
      </div>
    )
  }
  const { alt, label } = PHONE_CLIPS[media.id]
  return (
    <div className={styles.phone} data-film="" {...(hero ? { "data-hero": "" } : {})}>
      <PhoneFilm
        name={hero ? "iphone-hero" : `iphone-${media.id}`}
        label={hero ? "iPhone app" : label}
        alt={alt}
        file={media.file}
        size={PHONE_CLIP_SIZE}
        surface={surface}
        className={styles.film}
        phoneOnly={hero}
      />
    </div>
  )
}
