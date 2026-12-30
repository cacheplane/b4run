"use client"

import { usePathname } from "next/navigation"
import { DocsNavGroups } from "./DocsNavGroups"
import { DocsSearchTrigger } from "./DocsSearch"
import { DocsSectionSwitcher } from "./DocsSectionSwitcher"
import styles from "./docs-sidebar.module.css"

export function DocsSidebar() {
  const pathname = usePathname()

  return (
    <div data-docs-sidebar>
      <div className={styles.search} data-sidebar-search="">
        <DocsSectionSwitcher pathname={pathname} />
        <DocsSearchTrigger />
      </div>
      <DocsNavGroups pathname={pathname} variant="sidebar" />
    </div>
  )
}
