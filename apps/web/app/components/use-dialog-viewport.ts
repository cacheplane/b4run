"use client"

import { type RefObject, useEffect } from "react"

export function useDialogViewport(dialogRef: RefObject<HTMLDialogElement | null>, open: boolean) {
  // A phone keyboard covers the page without shrinking it: iOS reports the part
  // still visible only through visualViewport.
  useEffect(() => {
    const dialog = dialogRef.current
    const viewport = window.visualViewport
    if (!open || !dialog || !viewport) return
    const measure = () => {
      // Pinched in, the reader has chosen what to look at.
      if (viewport.scale !== 1) return
      const covered = dialog.clientHeight - viewport.offsetTop - viewport.height
      dialog.style.setProperty("--visible-top", `${Math.max(0, viewport.offsetTop)}px`)
      dialog.style.setProperty("--visible-bottom", `${Math.max(0, covered)}px`)
    }
    measure()
    viewport.addEventListener("resize", measure)
    viewport.addEventListener("scroll", measure)
    return () => {
      viewport.removeEventListener("resize", measure)
      viewport.removeEventListener("scroll", measure)
    }
  }, [dialogRef, open])
}
