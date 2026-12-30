"use client"
import type { ComponentProps } from "react"
import { ClipFilm } from "../framework/ClipFilm"
import { PhoneFrame } from "./PhoneFrame"

/** A recording of the iPhone app, in the phone; its Pause button stays outside. */
export function PhoneFilm(props: Omit<ComponentProps<typeof ClipFilm>, "frame">) {
  return <ClipFilm {...props} frame={PhoneFrame} />
}
