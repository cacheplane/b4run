import type { Metadata } from "next"
import Updates from "../../content/updates.mdx"
import { TextPage } from "../components/TextPage"
import { Button } from "../components/ui/Button"
import { SiteLink } from "../components/ui/SiteLink"
import { UPDATES_FORM_ENABLED } from "../lib/growth/updates-enabled"
import { JsonLd } from "../seo/JsonLd"
import { UPDATES_SEO_PAGE } from "../seo/registry"
import { toMetadata } from "../seo/resolve"
import { breadcrumbJsonLd, webPageJsonLd } from "../seo/structured-data"
import { FounderUpdatesForm } from "./FounderUpdatesForm"

const page = UPDATES_SEO_PAGE
export const metadata: Metadata = toMetadata(page)

export default function Page() {
  return (
    <TextPage>
      <JsonLd data={webPageJsonLd(page)} />
      <JsonLd data={breadcrumbJsonLd(page)} />
      <article className="prose-b4">
        <Updates />
      </article>
      {UPDATES_FORM_ENABLED ? (
        <FounderUpdatesForm />
      ) : (
        <div data-ui="panel" className="mt-8">
          <p className="text-h3 text-balance">Updates are not open yet. Check back soon.</p>
          <p className="mt-2 text-body-docs text-ink-muted">
            Until then, new releases and essays are on the blog.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2">
            <Button href="/blog">Read the blog</Button>
            <SiteLink href="/blog/rss.xml" target="_blank" data-ui="text-link">
              Follow the RSS feed
            </SiteLink>
          </div>
        </div>
      )}
    </TextPage>
  )
}
