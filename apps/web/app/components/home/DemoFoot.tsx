import type { ReactNode } from "react"
import v from "./visuals.module.css"

/** The control under a visual that moves or answers, which runs it again. */
export function DemoFoot({ children }: { readonly children: ReactNode }) {
  return <div className={v.demoFoot}>{children}</div>
}
