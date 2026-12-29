"use client"
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react"
import { Button } from "../../ui/Button"
import { Icon } from "../../ui/Icon"
import { SiteLink } from "../../ui/SiteLink"
import { REDUCE } from "../motion/media"
import styles from "./video.module.css"

/** How much of the video has to be on screen before it plays. */
const VISIBLE = 0.5

interface AutoplayVideoProps {
  readonly className?: string | undefined
  readonly poster: string
  readonly width: number
  readonly height: number
  readonly ariaLabel: string
  /** Where the recording can be opened by itself, offered if it fails to load. */
  readonly file: string
  /** The `<source>` elements. */
  readonly children: ReactNode
}

/**
 * A muted video that plays while half of it is on screen and the tab is in
 * front, and pauses otherwise. Browsers only autoplay muted video; this
 * recording has no audio, so nothing is lost.
 *
 * The visitor's choice wins: once they pause it, or it plays to the end,
 * nothing here starts it again, though the controls still do. Under
 * prefers-reduced-motion it never plays by itself, and turning the preference
 * on pauses a playback the visitor did not start. `preload="none"` keeps the
 * page to the poster until the video is first in view.
 *
 * Until it first plays, one Play button sits on the poster in place of the
 * browser's controls, which shade the picture. They take over from then on;
 * without JavaScript they are there from the start. If the recording cannot
 * load, the poster stays and a link to the file takes the button's place.
 */
export function AutoplayVideo({
  className,
  poster,
  width,
  height,
  ariaLabel,
  file,
  children,
}: AutoplayVideoProps) {
  const ref = useRef<HTMLVideoElement>(null)
  const playRef = useRef<HTMLButtonElement>(null)
  // Whether the Play button had focus when playback replaced it.
  const refocusRef = useRef(false)
  const [phase, setPhase] = useState<"server" | "poster" | "played" | "failed">("server")

  useLayoutEffect(() => {
    const video = ref.current
    if (video === null) return
    const onPlay = () => {
      refocusRef.current = playRef.current !== null && document.activeElement === playRef.current
      setPhase("played")
    }
    setPhase(video.paused ? "poster" : "played")
    video.addEventListener("play", onPlay)
    return () => video.removeEventListener("play", onPlay)
  }, [])

  // Focus moves once the video has its controls and the button is gone.
  useLayoutEffect(() => {
    if (phase !== "played" || !refocusRef.current) return
    refocusRef.current = false
    ref.current?.focus()
  }, [phase])

  useEffect(() => {
    const video = ref.current
    if (video === null) return
    const reduce = window.matchMedia(REDUCE)
    let visible = false
    // The visitor paused it, or it ended; cleared when it plays again.
    let held = false
    // The visitor started it, so reduced motion does not stop it.
    let chosen = false
    // The next `play` or `pause` event is ours, not the visitor's.
    let starting = false
    let pausing = false
    let failed = false
    const sync = () => {
      if (failed) return
      const wanted = visible && !document.hidden && !held && (chosen || !reduce.matches)
      if (wanted && video.paused) {
        starting = true
        video.muted = true
        video.play().catch(() => {
          starting = false
        })
      } else if (!wanted && !video.paused) {
        pausing = true
        video.pause()
      }
    }
    const onPlay = () => {
      if (!starting) chosen = true
      starting = false
      held = false
    }
    const onPause = () => {
      // A browser may pause a video itself in a hidden tab; that is no choice either.
      if (!pausing && !document.hidden) held = true
      pausing = false
    }
    const onEnded = () => {
      held = true
    }
    // The preference as it is now outranks a choice made before it changed.
    const onPreference = () => {
      if (reduce.matches) chosen = false
      sync()
    }
    // A failed <source> reports on itself and does not bubble; the last one ends the try.
    const sources = [...video.querySelectorAll("source")]
    const onError = () => {
      failed = true
      setPhase("failed")
    }
    video.addEventListener("play", onPlay)
    video.addEventListener("pause", onPause)
    video.addEventListener("ended", onEnded)
    video.addEventListener("error", onError)
    sources.at(-1)?.addEventListener("error", onError)
    reduce.addEventListener("change", onPreference)
    document.addEventListener("visibilitychange", sync)
    const observer =
      typeof IntersectionObserver === "undefined"
        ? undefined
        : new IntersectionObserver(
            (entries) => {
              visible = entries.at(-1)?.isIntersecting ?? false
              sync()
            },
            { threshold: VISIBLE },
          )
    observer?.observe(video)
    return () => {
      observer?.disconnect()
      video.removeEventListener("play", onPlay)
      video.removeEventListener("pause", onPause)
      video.removeEventListener("ended", onEnded)
      video.removeEventListener("error", onError)
      sources.at(-1)?.removeEventListener("error", onError)
      reduce.removeEventListener("change", onPreference)
      document.removeEventListener("visibilitychange", sync)
    }
  }, [])

  return (
    <div className={styles.player}>
      <video
        ref={ref}
        className={className}
        controls={phase === "server" || phase === "played"}
        tabIndex={phase === "played" ? 0 : undefined}
        muted
        playsInline
        preload="none"
        poster={poster}
        width={width}
        height={height}
        aria-label={ariaLabel}
      >
        {children}
      </video>
      {phase === "poster" ? (
        <Button
          ref={playRef}
          className={styles.play ?? ""}
          onClick={() => {
            const video = ref.current
            if (video === null) return
            video.muted = true
            video.play().catch(() => undefined)
          }}
        >
          <Icon name="play" />
          Play the demo
        </Button>
      ) : null}
      {phase === "failed" ? (
        <p className={styles.failed}>
          The demo video did not load.{" "}
          <SiteLink data-ui="text-link" href={file}>
            Open the recording
          </SiteLink>
        </p>
      ) : null}
    </div>
  )
}
