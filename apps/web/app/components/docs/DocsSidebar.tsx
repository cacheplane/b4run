"use client"

import { usePathname } from "next/navigation"
import { ApiNavigation } from "./api/ApiNavigation"
import { DocsNavGroups } from "./DocsNavGroups"
import { DocsSearchTrigger } from "./DocsSearch"
import { DocsSectionSwitcher } from "./DocsSectionSwitcher"
import styles from "./docs-sidebar.module.css"
import { isApiPath } from "./nav"

export function DocsSidebar() {
  const pathname = usePathname()

  return (
    <div data-docs-sidebar>
      <div className={styles.search} data-sidebar-search="">
        <DocsSectionSwitcher pathname={pathname} />
        <DocsSearchTrigger />
      </div>
      {isApiPath(pathname) ? (
        <ApiNavigation key={pathname} pathname={pathname} />
      ) : (
        <DocsNavGroups pathname={pathname} variant="sidebar" />
      )}
    </div>
  )
}
