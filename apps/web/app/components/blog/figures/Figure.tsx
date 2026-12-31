import type { ReactNode } from "react"
import styles from "./figures.module.css"

interface FigureProps {
  /** Unique in its post: the caption's id is made from it. */
  readonly number: number | string
  /** What the reader should take from the figure, as a full sentence. */
  readonly caption: string
  /** The text's width (600px), wider (860px), or the whole article column. */
  readonly width?: "text" | "wide" | "full"
  readonly children: ReactNode
}

/** A numbered figure: its content in a light frame, over a caption it cannot go without. */
export function Figure({ number, caption, width = "text", children }: FigureProps) {
  if (caption.trim() === "") throw new Error(`Figure ${number} needs a caption`)
  const captionId = `figure-${number}-caption`
  return (
    <figure data-figure data-width={width} aria-labelledby={captionId} className={styles.figure}>
      <div className={styles.frame}>{children}</div>
      <figcaption id={captionId}>
        <b>Figure {number}.</b> {caption}
      </figcaption>
    </figure>
  )
}
