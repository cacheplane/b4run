"use client"

import { usePathname } from "next/navigation"
import { useEffect, useState } from "react"
import { BrandLogo } from "./BrandLogo"
import { DesktopLinks } from "./DesktopLinks"
import { DocsSearch } from "./docs/DocsSearch"
import styles from "./homepage/header.module.css"
import { MobileMenu } from "./MobileMenu"
import { DOWNLOAD_PATH } from "./site-links"
import { Button } from "./ui/Button"
import { Icon } from "./ui/Icon"
import { SiteLink } from "./ui/SiteLink"

function GitHubIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      fill="currentColor"
      className="w-5 h-5"
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 0C5.37 0 0 5.37 0 12c0 5.3 3.438 9.8 8.205 11.387.6.113.82-.26.82-.577 0-.285-.01-1.04-.015-2.04-3.338.725-4.042-1.61-4.042-1.61-.547-1.387-1.335-1.757-1.335-1.757-1.09-.745.083-.73.083-.73 1.205.085 1.84 1.237 1.84 1.237 1.07 1.835 2.807 1.305 3.492.998.108-.775.42-1.305.762-1.605-2.665-.305-5.467-1.335-5.467-5.93 0-1.31.467-2.38 1.235-3.22-.123-.305-.535-1.527.118-3.18 0 0 1.008-.323 3.3 1.23.957-.267 1.98-.4 3-.405 1.02.005 2.043.138 3 .405 2.29-1.553 3.297-1.23 3.297-1.23.655 1.653.243 2.875.12 3.18.77.84 1.233 1.91 1.233 3.22 0 4.61-2.807 5.62-5.48 5.92.43.37.815 1.103.815 2.222 0 1.605-.015 2.898-.015 3.293 0 .32.217.697.825.578C20.565 21.795 24 17.297 24 12c0-6.63-5.37-12-12-12z"
      />
    </svg>
  )
}

export function HeaderInner({ repoUrl }: { readonly repoUrl: string }) {
  const pathname = usePathname()
  // /framework leads with its own "Get started", so the app's Download steps back there.
  const download = pathname === "/framework" ? "ghost" : "primary"
  const [stars, setStars] = useState<string | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    void fetch("/api/github-stars", { signal: controller.signal })
      .then((response) => response.json())
      .then(({ stars }) => {
        if (Number.isSafeInteger(stars) && stars >= 0) setStars(stars.toLocaleString("en-US"))
      })
      .catch(() => {})
    return () => controller.abort()
  }, [])
  const count =
    stars !== null ? (
      <>
        <Icon name="star" />
        {stars}
      </>
    ) : null
  return (
    <header
      data-layout={pathname.startsWith("/docs") ? "docs" : "site"}
      data-signal-surface="header"
      className={styles.header}
    >
      <div data-ui="container" className={styles.bar}>
        <BrandLogo variant="dark" />
        <nav aria-label="Main" className={styles.nav}>
          <DesktopLinks key={pathname} pathname={pathname} />
          <div className={styles.actions}>
            <SiteLink
              href={repoUrl}
              aria-label={
                stars === null
                  ? "GitHub (opens in a new tab)"
                  : `GitHub, ${stars} stars (opens in a new tab)`
              }
              data-cta-id="header_github"
              data-no-arrow
              className={styles.github}
            >
              <GitHubIcon />
              {count}
            </SiteLink>
            <Button href={DOWNLOAD_PATH} variant={download} size="md" data-cta-id="header_download">
              Download
            </Button>
          </div>
        </nav>
        <div className={styles.mobile}>
          <span className={styles.phoneDownload}>
            <Button href={DOWNLOAD_PATH} variant={download} size="md" data-cta-id="header_download">
              Download
            </Button>
          </span>
          <MobileMenu count={count} />
        </div>
      </div>
      <DocsSearch />
    </header>
  )
}
