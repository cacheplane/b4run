import type { CtaId } from "../../lib/analytics/events"
import { Button } from "../ui/Button"

// `latest/download` needs a fixed asset name; the release uploads this alias
// beside the versioned zip.
const LATEST_ZIP =
  "https://github.com/cacheplane/b4app/releases/latest/download/Agent-Workspace.zip"
const RELEASES = "https://github.com/cacheplane/b4app/releases"

/** The download itself. The beta site (test.b4.run) has pre-releases, which have no stable link. */
export function DownloadButton({
  beta,
  ctaId = beta ? "download_beta_releases" : "download_mac_zip",
}: {
  readonly beta: boolean
  /** The hero's button has the page's download ids. The others say where they are. */
  readonly ctaId?: CtaId
}) {
  return (
    <Button href={beta ? RELEASES : LATEST_ZIP} variant="accent" data-cta-id={ctaId} data-no-arrow>
      {beta ? "Beta releases on GitHub" : "Download for Mac"}
    </Button>
  )
}
