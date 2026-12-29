"use client"
import { useCallback, useEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { REDUCE } from "../homepage/motion/media"
import { Button } from "../ui/Button"
import type { Chapter, Cue } from "./film-source"
import styles from "./home-film.module.css"
import { ControlButton, Controls, Glyph, isShowing, PauseButton, THRESHOLDS } from "./playback"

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

/** The chapter a moment is in. */
export const chapterAt = (chapters: readonly Chapter[], time: number) =>
  Math.max(0, chapters.filter(({ start }) => time >= start).length - 1)

/** Just inside a chapter, so a player that rounds down does not stay in the one before. */
const INSIDE = 0.01

/**
 * The home film (marketing/film), over its poster, with subtitles under it and
 * its chapters under those. It loads and plays only while it is on screen in a
 * visible tab and has not been paused. Under reduced motion, without JavaScript,
 * and when it cannot load, the poster stands over the narration as a list.
 *
 * It is silent until asked, on the picture itself. Sound is a second file, so
 * nobody who leaves it off downloads it, and the voice cannot drift from the
 * picture. It speaks from the start of the chapter to the end of the film and
 * then goes on, silent. Off screen it waits, and it goes on as it was left. The
 * choice is kept only while the page is open, so a page never opens speaking.
 */
export function HomeFilm({
  cues,
  chapters,
  narrated,
}: {
  readonly cues: readonly Cue[]
  readonly chapters: readonly Chapter[]
  readonly narrated: boolean
}) {
  const stageRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const stillRef = useRef<HTMLCanvasElement>(null)
  const railRef = useRef<HTMLOListElement>(null)
  // Where the film is, or has to be once a file has loaded: another cut or the
  // narrated file takes up where the last one was.
  const placeRef = useRef(0)
  const [seen, setSeen] = useState(false)
  const [reduced, setReduced] = useState(false)
  const [tall, setTall] = useState(false)
  // Nothing is fetched until the film plays or a visitor picks a chapter.
  const [wanted, setWanted] = useState(false)
  const [paused, setPaused] = useState(false)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  // The narrated file, once asked for, stays: it is the same picture.
  const [voice, setVoice] = useState<"unused" | "loaded" | "failed">("unused")
  const [sound, setSound] = useState(false)
  // Played on request under reduced motion, once.
  const [asked, setAsked] = useState(false)
  const [subtitles, setSubtitles] = useState(true)
  const [line, setLine] = useState(-1)
  const [chapter, setChapter] = useState(0)
  const playing = seen && (!reduced || asked) && !paused && !failed
  const cut = tall ? "tall" : "wide"
  const src = wanted ? `${FILE}-${cut}${voice === "loaded" ? "-voice" : ""}.mp4` : null
  const speaks = narrated && voice !== "failed" && !failed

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
    const upright = window.matchMedia(TALL)
    let inView = false
    const update = () => {
      setSeen(inView && !document.hidden)
      setReduced(reduce.matches)
      setTall(upright.matches)
    }
    update()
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
    upright.addEventListener("change", update)
    return () => {
      observer.disconnect()
      document.removeEventListener("visibilitychange", update)
      reduce.removeEventListener("change", update)
      upright.removeEventListener("change", update)
    }
  }, [])

  useEffect(() => {
    if (playing) setWanted(true)
  }, [playing])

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

  /** Puts the subtitle and the chapters where the film is. */
  const follow = useCallback(() => {
    const video = videoRef.current
    if (video && video.readyState > 0) placeRef.current = video.currentTime
    const time = placeRef.current
    const index = chapterAt(chapters, time)
    const { start, end } = chapters[index] ?? { start: 0, end: 1 }
    setLine(cueAt(cues, time))
    setChapter(index)
    railRef.current?.style.setProperty("--played", String((time - start) / (end - start)))
  }, [cues, chapters])

  // `timeupdate` comes up to a quarter of a second late, so ask on every frame.
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const read = () => {
      follow()
      frame = requestAnimationFrame(read)
    }
    read()
    return () => cancelAnimationFrame(frame)
  }, [playing, follow])

  /** Goes to the start of a chapter. A paused film stays paused there. */
  function goTo(index: number) {
    const start = chapters[index]?.start ?? 0
    const video = videoRef.current
    placeRef.current = start && start + INSIDE
    // Before the file has loaded, `onLoadedMetadata` does this.
    if (video && video.readyState > 0) video.currentTime = placeRef.current
    setWanted(true)
    follow()
  }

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
    // The narrated file has to load, so the frame it takes over from stays up.
    const video = videoRef.current
    const still = stillRef.current
    if (video?.videoWidth && still && voice === "unused") {
      still.width = video.videoWidth
      still.height = video.videoHeight
      still.getContext("2d")?.drawImage(video, 0, 0)
    }
    // Safari lets a film speak only if it starts within the press itself.
    flushSync(() => {
      setWanted(true)
      setVoice("loaded")
      setSound(true)
      setPaused(false)
      if (reduced) setAsked(true)
    })
    goTo(chapter)
  }

  function finish() {
    setSound(false)
    setAsked(false)
    // Played again on request, it starts over.
    goTo(0)
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: A fieldset groups form fields; this is a player.
    <div
      role="group"
      aria-label="Film"
      className={styles.player}
      {...(asked ? { "data-asked": "" } : {})}
    >
      <div ref={stageRef} data-ui="frame" className={styles.stage}>
        <div className={styles.picture}>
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
              {narrated ? (
                <canvas ref={stillRef} className={styles.still} width={0} height={0} />
              ) : null}
              {failed ? null : (
                <video
                  ref={videoRef}
                  className={styles.video}
                  {...(src ? { src } : {})}
                  {...CUTS[cut]}
                  {...(ready && (!reduced || asked) ? { "data-ready": "" } : {})}
                  muted
                  loop={!sound}
                  playsInline
                  preload={wanted ? "auto" : "none"}
                  onLoadStart={() => setReady(false)}
                  onLoadedMetadata={({ currentTarget }) => {
                    currentTarget.currentTime = placeRef.current
                  }}
                  onSeeked={() => {
                    setReady(true)
                    follow()
                  }}
                  onPlaying={() => setReady(true)}
                  onEnded={finish}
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
          {speaks ? (
            <div className={styles.sound}>
              <Button className={styles.pill ?? ""} onClick={toggleSound}>
                <Glyph name={sound ? "sound" : "soundOff"} />
                {sound ? (
                  <>
                    Sound on<span className="sr-only">, turn off</span>
                  </>
                ) : (
                  "Sound off · Turn on"
                )}
              </Button>
            </div>
          ) : null}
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
      {speaks && !asked ? (
        <Button className={styles.ask ?? ""} onClick={toggleSound}>
          <Glyph name="play" />
          Play with sound
        </Button>
      ) : null}
      {failed ? null : (
        <div className={styles.bar}>
          <ol ref={railRef} className={styles.chapters} aria-label="Chapters">
            {chapters.map(({ label }, index) => (
              <li key={label}>
                <button
                  type="button"
                  className={styles.chapter}
                  {...(index < chapter ? { "data-played": "" } : {})}
                  {...(index === chapter ? { "aria-current": "true" as const } : {})}
                  onClick={() => goTo(index)}
                >
                  <span className={styles.track} aria-hidden="true" />
                  {label}
                </button>
              </li>
            ))}
          </ol>
          <Controls>
            <PauseButton paused={paused} subject="film" onToggle={() => setPaused(!paused)} />
            <ControlButton
              glyph={subtitles ? "subtitles" : "subtitlesOff"}
              label="Subtitles"
              pressed={subtitles}
              onClick={toggleSubtitles}
            />
            {speaks ? (
              <ControlButton
                glyph={sound ? "sound" : "soundOff"}
                label="Sound"
                pressed={sound}
                onClick={toggleSound}
              />
            ) : null}
          </Controls>
        </div>
      )}
      <ol className={styles.lines} {...(failed ? { "data-shown": "" } : {})}>
        {cues.map(({ start, text }) => (
          <li key={start}>{text}</li>
        ))}
      </ol>
    </div>
  )
}
