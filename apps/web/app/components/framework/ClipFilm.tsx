"use client"
import { type ComponentType, Fragment, type ReactNode, useEffect, useRef, useState } from "react"
import { track } from "../../lib/analytics/client"
import { SIGNAL_EVENTS, type SignalSurface } from "../../lib/analytics/events"
import { Glyph, isShowing, THRESHOLDS } from "../home/playback"
import { REDUCE } from "../homepage/motion/media"
import { Button } from "../ui/Button"
import styles from "./clip-film.module.css"
import { PhonePicture } from "./PhonePicture"

/** Below 768px a film is its taller cut, whose type is larger on a small screen. */
export const TALL = "(max-width: 47.999rem)"
/** How far outside the viewport a film gets its source. */
export const NEAR = "800px 0px"
const CUTS = {
  wide: { width: 1600, height: 1000 },
  tall: { width: 1000, height: 1250 },
} as const

/**
 * A short silent film (marketing/film) over its poster. It plays, looping, only
 * while a third of it shows in a visible tab and has not been paused, so never
 * while another view of its card is chosen. Under
 * reduced motion it is the poster until a visitor presses Play. Without
 * JavaScript, and when the film cannot load, it is the poster alone.
 *
 * A film normally has a wide and a tall cut. With `size` it has one, at every width:
 * its files are `file`.mp4 and `file`.png.
 */
export function ClipFilm({
  name,
  alt,
  file = `/media/framework/${name}`,
  surface = "framework",
  label = name,
  size,
  className,
  frame: Frame = Fragment,
  phoneOnly = false,
}: {
  readonly name: string
  readonly alt: string
  /** The public path of its files, up to the cut's name. */
  readonly file?: string
  /** The page a play is reported from. */
  readonly surface?: SignalSurface
  /** What its button calls it. */
  readonly label?: string
  readonly size?: { readonly width: number; readonly height: number }
  /** For the frame, whose ratio a film with one cut sets. */
  readonly className?: string | undefined
  /** What stands around the film, with its button outside. */
  readonly frame?: ComponentType<{ readonly children: ReactNode }> | typeof Fragment
  /** The page shows it below 768px only, so there its poster loads at once. */
  readonly phoneOnly?: boolean
}) {
  const frameRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const countedRef = useRef(false)
  const [near, setNear] = useState(false)
  const [seen, setSeen] = useState(false)
  const [reduced, setReduced] = useState(false)
  const [tall, setTall] = useState(false)
  /** What the visitor last pressed; until then it follows their motion setting. */
  const [choice, setChoice] = useState<"play" | "pause" | null>(null)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const wanted = choice === null ? !reduced : choice === "play"
  const playing = wanted && seen && !failed
  const cut = tall ? "tall" : "wide"
  const src = near ? `${size ? file : `${file}-${cut}`}.mp4` : null

  useEffect(() => {
    const frame = frameRef.current
    if (!frame || typeof IntersectionObserver === "undefined") return
    const reduce = window.matchMedia(REDUCE)
    const small = window.matchMedia(TALL)
    let inView = false
    const update = () => {
      setSeen(inView && !document.hidden)
      setReduced(reduce.matches)
      setTall(small.matches)
    }
    update()
    const approach = new IntersectionObserver(
      (entries) => {
        if (!entries.some(({ isIntersecting }) => isIntersecting)) return
        setNear(true)
        approach.disconnect()
      },
      { rootMargin: NEAR },
    )
    const view = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1)
        if (!entry) return
        // A film whose view is hidden reports a root of no height, which it would "fill".
        inView = entry.isIntersecting && isShowing(entry)
        update()
      },
      { threshold: THRESHOLDS },
    )
    approach.observe(frame)
    view.observe(frame)
    document.addEventListener("visibilitychange", update)
    reduce.addEventListener("change", update)
    small.addEventListener("change", update)
    return () => {
      approach.disconnect()
      view.disconnect()
      document.removeEventListener("visibilitychange", update)
      reduce.removeEventListener("change", update)
      small.removeEventListener("change", update)
    }
  }, [])

  useEffect(() => {
    const video = videoRef.current
    if (!video || !src) return
    // React does not write `muted` into the server's HTML, and only a muted film may start itself.
    video.muted = true
    if (!playing) {
      video.pause()
      return
    }
    let current = true
    video.play().catch((error: unknown) => {
      // The browser will not start it by itself (low power mode), so the button offers to.
      if (current && error instanceof DOMException && error.name === "NotAllowedError")
        setChoice("pause")
    })
    return () => {
      current = false
    }
  }, [playing, src])

  function handlePlaying() {
    setReady(true)
    if (countedRef.current) return
    countedRef.current = true
    track(SIGNAL_EVENTS.siteFilmPlay, { film: name, surface })
  }

  const poster = (
    // biome-ignore lint/performance/noImgElement: Its files are made at the size they are shown, and it stands in a <picture>.
    <img
      className={styles.poster}
      src={size ? `${file}.png` : `${file}-wide.png`}
      {...(size ?? CUTS.wide)}
      // The film over it carries the description while there is one.
      alt={failed ? alt : ""}
      loading={name === "hero" || phoneOnly ? "eager" : "lazy"}
      decoding="async"
    />
  )

  return (
    <div className={styles.clip}>
      <Frame>
        <div
          ref={frameRef}
          data-ui="frame"
          className={className ? `${styles.film} ${className}` : styles.film}
        >
          {phoneOnly ? (
            <PhonePicture>{poster}</PhonePicture>
          ) : (
            <picture>
              {size ? null : <source media={TALL} srcSet={`${file}-tall.png`} {...CUTS.tall} />}
              {poster}
            </picture>
          )}
          {failed ? null : (
            <video
              ref={videoRef}
              className={styles.video}
              aria-label={alt}
              {...(src ? { src } : {})}
              {...(size ?? CUTS[cut])}
              {...(ready && (!reduced || choice !== null) ? { "data-ready": "" } : {})}
              muted
              loop
              playsInline
              preload="none"
              onLoadStart={() => setReady(false)}
              onPlaying={handlePlaying}
              onError={() => setFailed(true)}
            />
          )}
        </div>
      </Frame>
      {/* The row keeps its height when the film fails, so nothing under it moves. */}
      <div className={styles.controls}>
        {failed ? null : (
          <Button
            variant="ghost"
            size="icon"
            aria-label={`${wanted ? "Pause" : "Play"} the ${label} film`}
            onClick={() => setChoice(wanted ? "pause" : "play")}
          >
            <Glyph name={wanted ? "pause" : "play"} />
          </Button>
        )}
      </div>
    </div>
  )
}
