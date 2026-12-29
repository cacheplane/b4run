import type { ReactNode } from "react"
import { DocsCalloutLabelsProvider } from "../components/docs/DocsCalloutLabels"
import { DocsMenu } from "../components/docs/DocsMenu"
import { DocsNoScriptNav } from "../components/docs/DocsNoScriptNav"
import { DocsSearchTrigger } from "../components/docs/DocsSearch"
import { DocsSidebar } from "../components/docs/DocsSidebar"
import { DocsTOC } from "../components/docs/DocsTOC"
import { ReadingLayout } from "../components/ReadingLayout"
import styles from "./docs-layout.module.css"

export default function DocsLayout({ children }: { children: ReactNode }) {
  return (
    <DocsCalloutLabelsProvider>
      <div data-docs-layout className={styles.layout}>
        <ReadingLayout
          left={<DocsSidebar />}
          leftLabel="Docs sidebar"
          right={<DocsTOC />}
          rightLabel="Page contents"
        >
          <DocsNoScriptNav />
          <div className={styles.bar}>
            <DocsMenu />
            {/* From 768px the header has no search button: the sidebar does, once it shows. */}
            <div className="max-md:hidden">
              <DocsSearchTrigger />
            </div>
          </div>
          {children}
        </ReadingLayout>
      </div>
    </DocsCalloutLabelsProvider>
  )
}
