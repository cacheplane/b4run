"use client"
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { play } from "../homepage/motion/animate"
import { REDUCE } from "../homepage/motion/media"
import { Button } from "../ui/Button"
import { Pill, SheetHead, Visual } from "./app-parts"
import { DemoFoot } from "./DemoFoot"
import v from "./visuals.module.css"

/* One edit, as ProjectSyncView reports it: the generation stays at the last saved
   snapshot until the Hub has the new one. */
const STEPS = [
  {
    status: "Saved · Generation\u00a011\u00a0· Backup only",
    message: "The Hub has this snapshot.",
    caption: "The last save is generation 11.",
    hold: 1200,
  },
  {
    status: "Waiting to sync · Generation\u00a011\u00a0· Backup only",
    message: "Waiting for a stable project.",
    caption: "You edit a file. The app waits a moment.",
    hold: 2000,
  },
  {
    status: "Saved · Generation\u00a012\u00a0· Backup only",
    message: "The Hub has this snapshot.",
    caption: "Your edit is saved as generation 12.",
    hold: 0,
  },
] as const
const LAST = STEPS.length - 1
const CAPTIONS = STEPS.map(({ caption }) => caption)

/** How much of the picture has to be on screen before it plays. */
const VISIBLE = 0.5

/** The status and message of a synced folder; the steps share a cell. */
function Progress({ step }: { readonly step: number }) {
  return (
    <span className={v.states}>
      {STEPS.map(({ status, message }, index) => (
        <span key={status} className={v.progress} data-step={index} data-active={index === step}>
          <span className={v.status}>{status}</span>
          <span className={v.muted}>{message}</span>
        </span>
      ))}
    </span>
  )
}

/**
 * Project sync's list of folders, playing one edit through once. The server draws
 * the last step, which is where it always ends: without JavaScript, under reduced
 * motion, or when the picture is already on screen as the page starts, that is
 * all it shows. Otherwise it goes back to the first step while still out of view,
 * plays when half of it is visible, and holds while the tab is hidden.
 */
export function SyncDemo() {
  const rootRef = useRef<HTMLDivElement>(null)
  const [step, setStep] = useState(LAST)
  const [playing, setPlaying] = useState(false)
  // Steps changed by the visitor or the timer fade in; the first render does not.
  const [moved, setMoved] = useState(false)

  const start = useCallback(() => {
    setMoved(true)
    setStep(0)
    setPlaying(true)
  }, [])

  useEffect(() => {
    const picture = rootRef.current?.querySelector('[role="img"]')
    const reduce = window.matchMedia(REDUCE)
    if (!picture || reduce.matches || typeof IntersectionObserver === "undefined") return
    let armed = false
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1)
        if (!entry) return
        if (!armed) {
          // Rewind only where nobody can see it happen.
          if (entry.isIntersecting) return observer.disconnect()
          armed = true
          setStep(0)
        } else if (entry.intersectionRatio >= VISIBLE) {
          observer.disconnect()
          start()
        }
      },
      { threshold: [0, VISIBLE] },
    )
    observer.observe(picture)
    const onPreference = () => {
      if (!reduce.matches) return
      observer.disconnect()
      setPlaying(false)
      setStep(LAST)
    }
    reduce.addEventListener("change", onPreference)
    return () => {
      observer.disconnect()
      reduce.removeEventListener("change", onPreference)
    }
  }, [start])

  // Hold each step, and hold it afresh after a hidden tab comes back.
  useEffect(() => {
    if (!playing) return
    if (step === LAST) return setPlaying(false)
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = () => {
      clearTimeout(timer)
      if (!document.hidden) timer = setTimeout(() => setStep(step + 1), STEPS[step]?.hold ?? 0)
    }
    run()
    document.addEventListener("visibilitychange", run)
    return () => {
      clearTimeout(timer)
      document.removeEventListener("visibilitychange", run)
    }
  }, [playing, step])

  useLayoutEffect(() => {
    if (!moved) return
    return play([
      {
        targets: rootRef.current?.querySelectorAll(`[data-step="${step}"], [data-line]`) ?? [],
        from: { opacity: 0 },
        to: { opacity: 1 },
        duration: 240,
      },
    ])
  }, [moved, step])

  return (
    <div ref={rootRef} className={v.demo}>
      <Visual label="The Project sync sheet in Agent Workspace. After an edit, the folder ~/repos/support-bot goes from saved at generation 11, to waiting to sync, to saved at generation 12, backup only. Each folder has History and Pause buttons.">
        <div className={v.sheet}>
          <SheetHead title="Project sync" action="Refresh" />
          <span className={v.muted}>
            Back up trusted B4 projects from this Mac to your Hub.
            <span className={v.wide}> Sync continues when you close this window.</span>
          </span>
          <div className={v.cards}>
            {["~/repos/support-bot", "~/repos/docs-agent"].map((folder, index) => (
              <div key={folder} className={v.card}>
                <span className={v.cardHead}>
                  <span className={v.cardName}>{folder}</span>
                  <span className={v.roomy}>
                    <Pill tone="outline">History…</Pill>
                  </span>
                  <span className={v.wide}>
                    <Pill tone="outline">Pause…</Pill>
                  </span>
                </span>
                {index === 0 ? (
                  <Progress step={step} />
                ) : (
                  <span className={v.progress}>
                    <span className={v.status}>
                      {"Saved · Generation\u00a04\u00a0· Backup only"}
                    </span>
                    <span className={v.muted}>The Hub has this snapshot.</span>
                  </span>
                )}
              </div>
            ))}
          </div>
          <span className={v.sheetActions}>
            <span className={v.wide}>
              <Pill tone="outline">Browse backups</Pill>
            </span>
            <Pill>Done</Pill>
            <Pill tone="ink">Choose folder…</Pill>
          </span>
        </div>
      </Visual>
      <DemoFoot text={CAPTIONS[step] ?? ""} texts={CAPTIONS}>
        <Button variant="secondary" size="sm" data-action="replay" onClick={start}>
          Replay
        </Button>
      </DemoFoot>
    </div>
  )
}
