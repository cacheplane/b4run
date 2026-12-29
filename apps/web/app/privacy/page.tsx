import type { Metadata } from "next"
import Privacy from "../../content/privacy.mdx"
import { TextPage } from "../components/TextPage"
import { JsonLd } from "../seo/JsonLd"
import { PRIVACY_SEO_PAGE } from "../seo/registry"
import { toMetadata } from "../seo/resolve"
import { breadcrumbJsonLd, webPageJsonLd } from "../seo/structured-data"

const page = PRIVACY_SEO_PAGE
export const metadata: Metadata = toMetadata(page)

export default function Page() {
  return (
    <TextPage>
      <JsonLd data={webPageJsonLd(page)} />
      <JsonLd data={breadcrumbJsonLd(page)} />
      <article className="prose-b4">
        <Privacy />
      </article>
    </TextPage>
  )
}
