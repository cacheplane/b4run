"use client"
import { useEffect, useRef, useState } from "react"
import { REDUCE } from "../homepage/motion/media"
import styles from "./home-film.module.css"
import { isShowing, PauseControl, THRESHOLDS } from "./playback"

/** Phones held upright get the taller cut, whose type is larger on a small screen. */
export const TALL = "(orientation: portrait) and (max-width: 47.999rem)"
const FILE = "/media/home/save-to-running"
const CUTS = {
  wide: { width: 1920, height: 1080 },
  tall: { width: 1080, height: 1350 },
} as const

export const FILM_LABEL =
  "An animation in four steps. A Finder folder of agents opens at support-bot, down to src/app/hello/index.ts. In a code editor, the agent's system prompt changes from greeting people in English to greeting them in French, and the file is saved. The save becomes Generation 12 on your hub, and a private LangSmith preview builds from it until it is ready. In Agent Workspace, Project sync shows the last preview as ready, and the agent in the project folder on your Mac answers: Bonjour, Ada!"

/**
 * The home film (marketing/film), over its poster. It loads and plays only while
 * it is on screen in a visible tab and has not been paused. Under reduced motion,
 * without JavaScript, and when it cannot load, the poster stands alone.
 */
export function HomeFilm() {
  const frameRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  // Null until the film is first in view: no source, so nothing is fetched.
  const [cut, setCut] = useState<keyof typeof CUTS | null>(null)
  const [showing, setShowing] = useState(false)
  const [paused, setPaused] = useState(false)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const playing = showing && !paused && !failed

  useEffect(() => {
    const frame = frameRef.current
    if (!frame || typeof IntersectionObserver === "undefined") return
    const reduce = window.matchMedia(REDUCE)
    const tall = window.matchMedia(TALL)
    let inView = false
    const update = () => {
      const show = inView && !document.hidden && !reduce.matches
      setShowing(show)
      if (show) setCut(tall.matches ? "tall" : "wide")
      if (reduce.matches) setReady(false)
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1)
        if (!entry) return
        inView = isShowing(entry)
        update()
      },
      { threshold: THRESHOLDS },
    )
    observer.observe(frame)
    document.addEventListener("visibilitychange", update)
    reduce.addEventListener("change", update)
    tall.addEventListener("change", update)
    return () => {
      observer.disconnect()
      document.removeEventListener("visibilitychange", update)
      reduce.removeEventListener("change", update)
      tall.removeEventListener("change", update)
    }
  }, [])

  useEffect(() => {
    const video = videoRef.current
    if (!video || !cut) return
    if (!playing) {
      video.pause()
      return
    }
    video.muted = true
    let current = true
    video.play().catch((error: unknown) => {
      // The browser will not start it by itself (low power mode), so the control offers to.
      if (current && error instanceof DOMException && error.name === "NotAllowedError")
        setPaused(true)
    })
    return () => {
      current = false
    }
  }, [playing, cut])

  return (
    <div>
      <div
        ref={frameRef}
        data-ui="frame"
        className={styles.film}
        role="img"
        aria-label={FILM_LABEL}
      >
        <div aria-hidden="true">
          <picture>
            <source media={TALL} srcSet={`${FILE}-tall.png`} {...CUTS.tall} />
            <img
              className={styles.poster}
              src={`${FILE}-wide.png`}
              {...CUTS.wide}
              alt=""
              loading="lazy"
              decoding="async"
            />
          </picture>
          {failed ? null : (
            <video
              ref={videoRef}
              className={styles.video}
              {...(cut ? { src: `${FILE}-${cut}.mp4` } : {})}
              {...CUTS[cut ?? "wide"]}
              {...(ready ? { "data-ready": "" } : {})}
              muted
              loop
              playsInline
              preload="none"
              onLoadStart={() => setReady(false)}
              onPlaying={() => setReady(true)}
              onError={() => setFailed(true)}
            />
          )}
        </div>
      </div>
      {failed ? null : (
        <PauseControl paused={paused} subject="film" onToggle={() => setPaused(!paused)} />
      )}
    </div>
  )
}
