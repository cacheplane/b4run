import { useEffect, useState } from "react"
import { cancelRender, continueRender, delayRender, staticFile, useCurrentFrame, useVideoConfig } from "remotion"
import { AgentWorkspace, AllowPointer } from "./AgentWorkspace"
import { Editor, SaveKeys } from "./Editor"
import { fileRow, Finder, FinderPointer } from "./Finder"
import { C, paint } from "./kit"
import { type Camera, type Layout, ZOOM } from "./layout"
import { approach, clamp, logMix, mix, settle } from "./motion"
import { Hub, Mac, Preview, Signal, Snapshot, SyncState, Tracks } from "./Pipeline"
import { T } from "./timing"

/** From one framing to another, about the point both share. */
function between(p: number, a: Camera, b: Camera): Camera {
  if (p <= 0) return a
  const zoom = logMix(p, a.zoom, b.zoom)
  const q =
    Math.abs(a.zoom - b.zoom) < 1e-3
      ? p
      : (1 / zoom - 1 / a.zoom) / (1 / b.zoom - 1 / a.zoom)
  return { x: mix(q, a.x, b.x), y: mix(q, a.y, b.y), zoom }
}

function cameraAt(t: number, l: Layout): Camera {
  const full: Camera = { x: l.mac.x, y: l.mac.y, zoom: ZOOM }
  const c = l.camera
  const moves: readonly (readonly [at: number, half: number, to: Camera])[] = [
    [T.edit + 0.2, 0.2, c.editor],
    [T.close, 0.2, c.code],
    [T.folder, 0.19, c.folder],
    [T.toHub - 0.25, 0.17, c.first],
    [T.toPreview - 0.05, 0.17, c.second],
    [T.split - 0.05, 0.22, c.build],
    [T.whole, 0.18, c.whole],
    [T.dive, 0.17, c.status],
    [T.thread, 0.2, c.reply],
    [T.back - 0.05, 0.12, full],
  ]
  return moves.reduce((from, [at, half, to]) => between(settle(t, at, half), from, to), full)
}

/** The window on the Mac: the Finder, the editor, the Finder, the app, and the Finder. */
function MacWindow({ t, l }: { t: number; l: Layout }) {
  const { width, height } = l.window
  const wide = l.id === "wide"
  const row = fileRow(l, t)
  const grow = settle(t, T.edit, 0.085) - settle(t, T.folder, 0.1)
  const iris = settle(t, T.app, 0.12)
  const back = settle(t, T.back, 0.09)
  const entry = wide ? { x: width, y: height / 2 } : { x: width / 2, y: height }
  const reach = Math.hypot(width, height)
  const id = l.id
  return (
    <g>
      <clipPath id={`window-${id}`}>
        <rect width={width} height={height} rx={16} />
      </clipPath>
      <g clipPath={`url(#window-${id})`}>
        {grow < 1 || t >= T.back ? <Finder t={t < T.back ? t : 0} l={l} /> : null}
        {t >= T.edit && t < T.folder + 0.9 ? (
          <>
            <clipPath id={`editor-${id}`}>
              <rect
                x={mix(grow, row.x, 0)}
                y={mix(grow, row.y, 0)}
                width={mix(grow, row.width, width)}
                height={mix(grow, row.height, height)}
                rx={mix(grow, 8, 16)}
              />
            </clipPath>
            <g
              clipPath={`url(#editor-${id})`}
              opacity={t < T.folder ? 1 : clamp((grow - 0.01) * 25)}
            >
              <rect width={width} height={height} fill={paint(approach(grow, 0, 0.12), C.lime, C.ink)} />
              <g opacity={approach(grow, 0.08, 0.02)}>
                <Editor t={t} l={l} />
              </g>
            </g>
          </>
        ) : null}
        {t >= T.app ? (
          <>
            <clipPath id={`app-${id}`}>
              {t < T.back ? (
                <circle cx={entry.x} cy={entry.y} r={reach * iris} />
              ) : (
                <rect width={width} height={height * (1 - back)} />
              )}
            </clipPath>
            <g clipPath={`url(#app-${id})`}>
              <AgentWorkspace t={t} l={l} />
            </g>
          </>
        ) : null}
      </g>
      <rect width={width} height={height} rx={16} fill="none" stroke={C.edge} />
      <SyncState t={t} l={l} />
      <SaveKeys t={t} l={l} />
      <FinderPointer t={t} l={l} />
      <AllowPointer t={t} l={l} />
    </g>
  )
}

export function Film({ l }: { l: Layout }) {
  const [handle] = useState(() => delayRender("fonts"))
  useEffect(() => {
    Promise.all([document.fonts.load("500 16px Hanken"), document.fonts.load("400 16px Mono")])
      .then(() => continueRender(handle))
      .catch(cancelRender)
  }, [handle])
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const t = frame / fps
  const { width, height } = l.frame
  const camera = cameraAt(t, l)
  const face = (family: string, file: string) =>
    `@font-face{font-family:${family};src:url("${staticFile(file)}") format("truetype");font-weight:100 900}`
  return (
    <svg
      width="100%"
      height="100%"
      viewBox={`0 0 ${width} ${height}`}
      textRendering="geometricPrecision"
      role="img"
      aria-label="Film"
    >
      <style>{face("Hanken", "HankenGrotesk.ttf") + face("Mono", "JetBrainsMono.ttf")}</style>
      <rect width={width} height={height} fill={C.surface} />
      <g
        transform={`translate(${width / 2} ${height / 2}) scale(${camera.zoom}) translate(${-camera.x} ${-camera.y})`}
      >
        <Tracks t={t} l={l} />
        <Mac t={t} l={l} />
        <Hub t={t} l={l} />
        <Preview t={t} l={l} />
        <g
          transform={`translate(${l.mac.x} ${l.mac.y}) scale(${1 / ZOOM}) translate(${-l.window.width / 2} ${-l.window.height / 2})`}
        >
          <MacWindow t={t} l={l} />
        </g>
        <Snapshot t={t} l={l} />
        <Signal t={t} l={l} />
      </g>
    </svg>
  )
}
