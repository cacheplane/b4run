import type { ReactNode } from "react"
import { AppCapture, CapabilityCard, type View } from "../framework/CapabilityCard"
import { ClipFilm } from "../framework/ClipFilm"
import type { ShotSize } from "../framework/shots"
import { ApprovalDemo } from "../home/ApprovalDemo"
import { SyncDemo } from "../home/SyncDemo"
import { PhoneShots } from "../phone/PhoneShots"
import { phoneShots } from "../phone/phone-shots"
import styles from "./app-landing.module.css"
import type { AppCapability, CapabilityId } from "./copy"
import { clipPath, shotPath } from "./media"

const demos: Partial<Record<CapabilityId, ReactNode>> = {
  attended: (
    <div className={styles.answerable}>
      <ApprovalDemo />
      <p>Choose an answer to try it.</p>
    </div>
  ),
  saved: <SyncDemo />,
}

/** A capability of the app: its film, a capture and a demo, whichever there are, in that order. */
export function AppCapabilityCard({
  capability: { id, title, copy, film, shot, phone = [], link },
  filmReady,
  shotSize,
}: {
  readonly capability: AppCapability
  readonly filmReady: boolean
  readonly shotSize: ShotSize | null
}) {
  const demo = demos[id]
  const phones = phoneShots(phone)
  const views: View[] = [
    ...(filmReady && film
      ? [
          {
            id: "film" as const,
            label: "Film",
            content: <ClipFilm name={id} alt={film} file={clipPath(id)} surface="app" />,
          },
        ]
      : []),
    ...(shotSize && shot
      ? [
          {
            id: "shot" as const,
            label: "In the app",
            content: <AppCapture src={shotPath(id)} {...shot} size={shotSize} boxed />,
          },
        ]
      : []),
    ...(phones.length > 0
      ? [
          {
            id: "shot" as const,
            label: "In the app",
            content: <PhoneShots ids={phone} shots={phones} />,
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
      mediaClassName={phones.length > 0 ? styles.phones : styles.level}
    />
  )
}
