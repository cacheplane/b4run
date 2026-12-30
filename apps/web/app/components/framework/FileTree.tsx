import { Fragment } from "react"
import type { FileList } from "./file-lists"
import styles from "./framework.module.css"

/** A folder and the files in it, each with a word on what it is. */
export function FileTree({ list: { root, files } }: { readonly list: FileList }) {
  return (
    <div className={styles.folder}>
      <p>{root}</p>
      <ul>
        {files.map(({ path, note }) => (
          <li key={path}>
            <code>
              {path.split(/(?<=\/)/).map((part) => (
                <Fragment key={part}>
                  {part}
                  <wbr />
                </Fragment>
              ))}
            </code>
            <span>{note}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
