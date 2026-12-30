import { headers } from "next/headers"
import { AppLanding } from "../components/app-landing/AppLanding"
import { flavourForHost, hostFromHeaders } from "../lib/app-host"
import { JsonLd } from "../seo/JsonLd"
import { APP_SEO_PAGE } from "../seo/registry"
import { toMetadata } from "../seo/resolve"
import { breadcrumbJsonLd, softwareApplicationJsonLd, webPageJsonLd } from "../seo/structured-data"

export const metadata = toMetadata(APP_SEO_PAGE)

/** Rendered per request: the beta site offers the pre-releases, every other host the latest zip. */
export default async function AgentWorkspacePage() {
  const beta = flavourForHost(hostFromHeaders(await headers())) === "beta"
  return (
    <>
      <JsonLd data={webPageJsonLd(APP_SEO_PAGE)} />
      <JsonLd data={softwareApplicationJsonLd(APP_SEO_PAGE)} />
      <JsonLd data={breadcrumbJsonLd(APP_SEO_PAGE)} />
      <AppLanding beta={beta} />
    </>
  )
}
