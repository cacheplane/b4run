import { useCurrentFrame, useVideoConfig } from "remotion"
import film from "../../../films/guarded/film.json"
import { AgentWorkspace, AllowPointer, type Moments } from "../../AgentWorkspace"
import { C } from "../../kit"
import { type Layout, tall, wide } from "../../layout"
import { settle } from "../../motion"
import { Stage } from "../../Stage"
import type { Clip } from "../clip"

/**
 * A tool that asks first, in Agent Workspace: the home film's own thread, card and
 * pointer. The thread is open from the start, so its Project sync sheet never shows.
 */
const T: Moments = { ...film.beats, synced: -10, thread: -10 }

export function Guarded({ l: clip }: { l: Clip }) {
  const t = useCurrentFrame() / useVideoConfig().fps
  const { width, height } = clip.frame
  const margin = 16
  const l: Layout = {
    ...(clip.id === "wide" ? wide : tall),
    window: { width: width - margin * 2, height: height - margin * 2 },
  }
  const { window } = l
  const back = settle(t, T.back, 0.09)
  return (
    <Stage width={width} height={height}>
      <g transform={`translate(${margin} ${margin})`}>
        <clipPath id="window">
          <rect {...window} rx={16} />
        </clipPath>
        <clipPath id="shown">
          <rect width={window.width} height={window.height * (1 - back)} />
        </clipPath>
        <g clipPath="url(#window)">
          {/* The empty thread it opens with, uncovered at the end. */}
          <AgentWorkspace t={0} l={l} T={T} />
          <g clipPath="url(#shown)">
            <AgentWorkspace t={t} l={l} T={T} />
          </g>
        </g>
        <rect {...window} rx={16} fill="none" stroke={C.edge} />
        <AllowPointer t={t} l={l} T={T} />
      </g>
    </Stage>
  )
}
