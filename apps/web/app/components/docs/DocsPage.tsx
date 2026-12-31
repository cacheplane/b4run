import type { ComponentType } from "react"
import { getPrompt, type PromptSlug } from "../../../content/prompts"
import { JsonLd } from "../../seo/JsonLd"
import { resolveApiSeoPage, resolveStaticSeoPage } from "../../seo/resolve"
import { breadcrumbJsonLd, techArticleJsonLd } from "../../seo/structured-data"
import { InspectorProvider } from "../turn-inspector/inspector-context"
import { ApiPage } from "./api/ApiPage"
import { DocsBreadcrumb } from "./DocsBreadcrumb"
import { DocsPrevNext } from "./DocsPrevNext"
import { LegacyAnchorRedirect } from "./LegacyAnchorRedirect"
import { legacyRedirectsFor } from "./legacy-anchors"
import { MobileDocsTOC } from "./MobileDocsTOC"
import { isApiPath } from "./nav"
import { PageActions } from "./PageActions"

interface Props {
  readonly href: string
  readonly Content?: ComponentType
  readonly promptSlug?: PromptSlug
  readonly promptPitch?: string
}

export function DocsPage({ href, Content, promptSlug }: Props) {
  const prompt = promptSlug ? getPrompt(promptSlug) : null
  const api = isApiPath(href)
  const seoPage = api ? resolveApiSeoPage(href) : resolveStaticSeoPage(href)
  const slug = href.replace(/^\/docs\//, "").replace(/\/+$/, "")

  return (
    <>
      {seoPage?.kind === "TechArticle" ? (
        <>
          <JsonLd data={techArticleJsonLd(seoPage)} />
          <JsonLd data={breadcrumbJsonLd(seoPage)} />
        </>
      ) : null}
      <div data-docs-toolbar className="flex items-center justify-between gap-2 md:gap-4">
        <DocsBreadcrumb
          href={href}
          {...(api && seoPage ? { crumbs: seoPage.breadcrumbs.slice(1) } : {})}
        />
        <PageActions slug={slug} {...(prompt?.body ? { promptBody: prompt.body } : {})} />
      </div>
      <div className="hidden lg:block xl:hidden">
        <MobileDocsTOC />
      </div>
      <article className="prose-b4">
        <LegacyAnchorRedirect redirects={legacyRedirectsFor(href)} />
        <InspectorProvider>
          {api && <ApiPage href={href} />}
          {Content && <Content />}
        </InspectorProvider>
      </article>
      {!api && <DocsPrevNext href={href} />}
    </>
  )
}
