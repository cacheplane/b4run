import { DeveloperHome } from "../components/homepage/DeveloperHome"
import { JsonLd } from "../seo/JsonLd"
import { FRAMEWORK_SEO_PAGE } from "../seo/registry"
import { toMetadata } from "../seo/resolve"
import { breadcrumbJsonLd, webPageJsonLd } from "../seo/structured-data"

export const metadata = toMetadata(FRAMEWORK_SEO_PAGE)

export default function FrameworkPage() {
  return (
    <>
      <JsonLd data={webPageJsonLd(FRAMEWORK_SEO_PAGE)} />
      <JsonLd data={breadcrumbJsonLd(FRAMEWORK_SEO_PAGE)} />
      <DeveloperHome />
    </>
  )
}
