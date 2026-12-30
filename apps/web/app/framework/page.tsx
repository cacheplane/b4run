import { FrameworkHome } from "../components/framework/FrameworkHome"
import { frameworkVersion } from "../components/framework/version"
import { JsonLd } from "../seo/JsonLd"
import { FRAMEWORK_SEO_PAGE } from "../seo/registry"
import { toMetadata } from "../seo/resolve"
import { breadcrumbJsonLd, softwareSourceCodeJsonLd, webPageJsonLd } from "../seo/structured-data"

export const metadata = toMetadata(FRAMEWORK_SEO_PAGE)

export default function FrameworkPage() {
  return (
    <>
      <JsonLd data={webPageJsonLd(FRAMEWORK_SEO_PAGE)} />
      <JsonLd data={softwareSourceCodeJsonLd(FRAMEWORK_SEO_PAGE, frameworkVersion())} />
      <JsonLd data={breadcrumbJsonLd(FRAMEWORK_SEO_PAGE)} />
      <FrameworkHome />
    </>
  )
}
