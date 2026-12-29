"use client"
import { useEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { REDUCE } from "../homepage/motion/media"
import type { Cue } from "./film-source"
import styles from "./home-film.module.css"
import { ControlButton, Controls, isShowing, PauseButton, THRESHOLDS } from "./playback"

/** Phones held upright get the taller cut, whose type is larger on a small screen. */
export const TALL = "(orientation: portrait) and (max-width: 47.999rem)"
const FILE = "/media/home/save-to-running"
const CUTS = {
  wide: { width: 1920, height: 1080 },
  tall: { width: 1080, height: 1350 },
} as const

export const FILM_LABEL =
  "A film: the support-bot agent gets a refundOrder tool and a line that makes every call to it need approval. The project is saved. In the Finder, the changed files and their folders show that they are syncing, then a check, and a new snapshot goes to the hub. A private preview is built and checked while the old one serves, then replaces it. On the Mac, the agent stops for approval before it refunds order 1042."

/** Where a visitor's choice about subtitles is kept until they close the tab. */
export const SUBTITLES_KEY = "b4-film-subtitles"

/** The line for a moment of the film, or -1 between lines. */
export const cueAt = (cues: readonly Cue[], time: number) =>
  cues.findIndex(({ start, end }) => time >= start && time < end)

/**
 * The home film (marketing/film), over its poster, with subtitles under it. It
 * loads and plays only while it is on screen in a visible tab and has not been
 * paused. Under reduced motion, without JavaScript, and when it cannot load, the
 * poster stands over the narration as a list.
 *
 * It is silent until asked. Sound is a second file, so nobody who leaves it off
 * downloads it, and the voice cannot drift from the picture. It plays once from
 * the start and then goes on, silent. Leaving the film turns it off too, so it
 * never speaks by itself when the visitor comes back.
 */
export function HomeFilm({
  cues,
  narrated,
}: {
  readonly cues: readonly Cue[]
  readonly narrated: boolean
}) {
  const stageRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  // Null until the film is first in view: no source, so nothing is fetched.
  const [cut, setCut] = useState<keyof typeof CUTS | null>(null)
  const [showing, setShowing] = useState(false)
  const [paused, setPaused] = useState(false)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  // The narrated file, once asked for, stays: it is the same picture.
  const [voice, setVoice] = useState<"unused" | "loaded" | "failed">("unused")
  const [sound, setSound] = useState(false)
  const [subtitles, setSubtitles] = useState(true)
  const [line, setLine] = useState(-1)
  const playing = showing && !paused && !failed
  const src = cut ? `${FILE}-${cut}${voice === "loaded" ? "-voice" : ""}.mp4` : null

  useEffect(() => {
    try {
      if (sessionStorage.getItem(SUBTITLES_KEY) === "off") setSubtitles(false)
    } catch {
      // Storage is blocked, so they stay on.
    }
  }, [])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage || typeof IntersectionObserver === "undefined") return
    const reduce = window.matchMedia(REDUCE)
    const tall = window.matchMedia(TALL)
    let inView = false
    const update = () => {
      const show = inView && !document.hidden && !reduce.matches
      setShowing(show)
      if (show) setCut(tall.matches ? "tall" : "wide")
      else setSound(false)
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
    observer.observe(stage)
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
    if (!video || !src) return
    video.muted = !sound
    if (!playing) {
      video.pause()
      return
    }
    let current = true
    video.play().catch((error: unknown) => {
      // The browser will not start it by itself (low power mode), so the control offers to.
      if (current && error instanceof DOMException && error.name === "NotAllowedError")
        setPaused(true)
    })
    return () => {
      current = false
    }
  }, [playing, src, sound])

  // `timeupdate` comes up to a quarter of a second late, so ask on every frame.
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const read = () => {
      const video = videoRef.current
      if (video) setLine(cueAt(cues, video.currentTime))
      frame = requestAnimationFrame(read)
    }
    read()
    return () => cancelAnimationFrame(frame)
  }, [playing, cues])

  function toggleSubtitles() {
    setSubtitles(!subtitles)
    try {
      sessionStorage.setItem(SUBTITLES_KEY, subtitles ? "off" : "on")
    } catch {
      // Storage is blocked, so the choice lasts until the page is left.
    }
  }

  function toggleSound() {
    if (sound) {
      setSound(false)
      return
    }
    // Safari lets a film speak only if it starts within the press itself.
    flushSync(() => {
      setVoice("loaded")
      setSound(true)
      setPaused(false)
    })
    if (videoRef.current) videoRef.current.currentTime = 0
  }

  return (
    <div>
      <div ref={stageRef} data-ui="frame" className={styles.stage}>
        <div className={styles.film} role="img" aria-label={FILM_LABEL}>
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
                {...(src ? { src } : {})}
                {...CUTS[cut ?? "wide"]}
                {...(ready ? { "data-ready": "" } : {})}
                muted
                loop={!sound}
                playsInline
                preload="none"
                onLoadStart={() => setReady(false)}
                onPlaying={() => setReady(true)}
                onEnded={() => setSound(false)}
                onError={() => {
                  setSound(false)
                  if (voice === "loaded") setVoice("failed")
                  else setFailed(true)
                }}
              >
                <track kind="captions" srcLang="en" label="English" src={`${FILE}.en.vtt`} />
              </video>
            )}
          </div>
        </div>
        {failed ? null : (
          <p className={styles.subtitles} aria-hidden="true">
            {cues.map(({ start, text }, index) => (
              <span key={start} {...(subtitles && index === line ? { "data-current": "" } : {})}>
                {text}
              </span>
            ))}
          </p>
        )}
      </div>
      {failed ? null : (
        <Controls>
          <PauseButton paused={paused} subject="film" onToggle={() => setPaused(!paused)} />
          <ControlButton
            glyph={subtitles ? "subtitles" : "subtitlesOff"}
            label="Subtitles"
            pressed={subtitles}
            onClick={toggleSubtitles}
          />
          {narrated && voice !== "failed" ? (
            <ControlButton
              glyph={sound ? "sound" : "soundOff"}
              label="Sound"
              pressed={sound}
              onClick={toggleSound}
            />
          ) : null}
        </Controls>
      )}
      <ol className={styles.lines} {...(failed ? { "data-shown": "" } : {})}>
        {cues.map(({ start, text }) => (
          <li key={start}>{text}</li>
        ))}
      </ol>
    </div>
  )
}
