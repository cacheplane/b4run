import Image from "next/image"
import { Fragment, type ReactNode } from "react"
import styles from "./home.module.css"
import { HUB_SETUPS } from "./hub-setup"

/* The first command of each guide, without the options a reader fills in. */
const [compose = "", helm = ""] = HUB_SETUPS.map(
  ({ commands }) => commands[0]?.split(" --version")[0] ?? "",
)

const AGENTS = [
  { name: "Claude Code", src: "/integrations/claude-color.svg" },
  { name: "Codex", src: "/integrations/codex-color.svg" },
  { name: "Your B4 agents", src: "/brand/b4-icon-black.svg" },
] as const

function Mark({ src }: { readonly src: string }) {
  return <span className={styles.sceneMark} style={{ maskImage: `url("${src}")` }} />
}

/** The pictures on the small tiles. They repeat the words beside them, so none is announced. */
export const WHY_SCENES: Readonly<Record<"local" | "hub" | "folders", ReactNode>> = {
  local: (
    <div className={styles.sceneAgents} aria-hidden="true">
      {AGENTS.map(({ name, src }) => (
        <span key={name}>
          <Image src={src} width={22} height={22} alt="" />
          {name}
          <i />
        </span>
      ))}
    </div>
  ),
  hub: (
    <div className={styles.sceneHub} aria-hidden="true">
      <code>
        <span>{compose}</span>
        <span>
          {helm.split(/(?<=[^/]\/)(?=[^/])/).map((part) => (
            <Fragment key={part}>
              {part}
              <wbr />
            </Fragment>
          ))}
        </span>
      </code>
      <div>
        <Mark src="/logos/docker.svg" />
        <Mark src="/logos/kubernetes.svg" />
        <b>MIT licensed</b>
      </div>
    </div>
  ),
  folders: (
    <div className={styles.sceneFlow} aria-hidden="true">
      <span>
        <Image src="/brand/b4-icon-black.svg" width={26} height={26} alt="" />
      </span>
      <svg viewBox="0 0 100 14" preserveAspectRatio="none" aria-hidden="true">
        <path d="M2 7h94" />
        <path d="M90 2l6 5-6 5" />
      </svg>
      <span>
        <Image src="/integrations/langsmith.svg" width={26} height={26} alt="" />
      </span>
    </div>
  ),
}
