import type { ReactNode } from "react"
import { AppCapture, CapabilityCard, type View } from "./CapabilityCard"
import { ClipFilm } from "./ClipFilm"
import type { Capability } from "./capabilities"
import { FileTree } from "./FileTree"
import styles from "./framework.module.css"
import { shotSize } from "./shots"

/** A capability of the framework, proved by a film, the code or the app. */
export function CapabilitySection({
  capability: { id, title, copy, film, shot, files, links },
  code,
  filmReady,
}: {
  readonly capability: Capability
  readonly code: ReactNode
  readonly filmReady: boolean
}) {
  const tree = files ? <FileTree list={files.list} /> : null
  const views: View[] = [
    ...(filmReady
      ? [{ id: "film" as const, label: "Film", content: <ClipFilm name={id} alt={film} /> }]
      : []),
    {
      id: "code",
      label: "Code",
      content: (
        <div className={styles.codeView}>
          {files?.place === "above" ? tree : null}
          {code}
          {files?.place === "below" ? tree : null}
        </div>
      ),
    },
    ...(shot
      ? [
          {
            id: "shot" as const,
            // "In" gives way on the narrowest phones, and is still read.
            label: (
              <>
                <span className={styles.viewIn}>In </span>Agent Workspace
              </>
            ),
            content: (
              <AppCapture
                src={`/media/framework/${shot.file}`}
                alt={shot.alt}
                caption={shot.caption}
                size={shotSize(shot.file)}
              />
            ),
          },
        ]
      : []),
  ]
  return <CapabilityCard id={id} title={title} copy={copy} links={links} views={views} />
}
