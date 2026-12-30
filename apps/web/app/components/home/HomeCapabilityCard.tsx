import type { ReactNode } from "react"
import { AppCapture, CapabilityCard, type View } from "../framework/CapabilityCard"
import { ClipFilm } from "../framework/ClipFilm"
import type { ShotSize } from "../framework/shots"
import { ApprovalDemo } from "./ApprovalDemo"
import type { CapabilityId, HomeCapability } from "./copy"
import styles from "./home.module.css"
import { clipPath, shotPath } from "./media"
import { SyncDemo } from "./SyncDemo"

const demos: Partial<Record<CapabilityId, ReactNode>> = {
  attended: <ApprovalDemo />,
  saved: <SyncDemo />,
}

/** A capability of the app: its film, a capture and a demo, whichever there are, in that order. */
export function HomeCapabilityCard({
  capability: { id, title, copy, film, shot, link },
  filmReady,
  shotSize,
}: {
  readonly capability: HomeCapability
  readonly filmReady: boolean
  readonly shotSize: ShotSize | null
}) {
  const demo = demos[id]
  const views: View[] = [
    ...(filmReady
      ? [
          {
            id: "film" as const,
            label: "Film",
            content: <ClipFilm name={id} alt={film} file={clipPath(id)} surface="home" />,
          },
        ]
      : []),
    ...(shotSize
      ? [
          {
            id: "shot" as const,
            label: "In the app",
            content: <AppCapture src={shotPath(id)} {...shot} size={shotSize} boxed />,
          },
        ]
      : []),
    ...(demo ? [{ id: "demo" as const, label: "Try it", content: demo }] : []),
  ]
  return (
    <CapabilityCard
      id={id}
      title={title}
      copy={copy}
      links={[link]}
      views={views}
      mediaClassName={styles.level}
    />
  )
}
