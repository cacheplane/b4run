import { type ReactNode, useEffect, useState } from "react"
import { cancelRender, continueRender, delayRender, staticFile } from "remotion"
import { C } from "./kit"

const face = (family: string, file: string) =>
  `@font-face{font-family:${family};src:url("${staticFile(file)}") format("truetype");font-weight:100 900}`

/** Every film's picture: its drawing grid on the surface colour, once the fonts are in. */
export function Stage({ width, height, children }: {
  width: number
  height: number
  children: ReactNode
}) {
  const [handle] = useState(() => delayRender("fonts"))
  useEffect(() => {
    Promise.all([document.fonts.load("500 16px Hanken"), document.fonts.load("400 16px Mono")])
      .then(() => continueRender(handle))
      .catch(cancelRender)
  }, [handle])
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
      {children}
    </svg>
  )
}
