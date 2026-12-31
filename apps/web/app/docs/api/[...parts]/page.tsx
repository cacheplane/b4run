import { notFound } from "next/navigation"
import { index } from "../../../../lib/api/read.mjs"
import { API_REFERENCE_PAGES } from "../../../components/docs/api-reference-pages"
import { DocsPage } from "../../../components/docs/DocsPage"
import { resolveApiSeoPage, toMetadata } from "../../../seo/resolve"

const landings = new Set<string>(API_REFERENCE_PAGES.map(({ href }) => href))
const routes = new Set(
  [...index.entries, ...index.symbols]
    .map(({ href }) => href)
    .filter((href) => !landings.has(href)),
)

export function generateStaticParams() {
  return Array.from(routes, (href) => ({ parts: href.slice("/docs/api/".length).split("/") }))
}

type Props = { params: Promise<{ parts: string[] }> }
async function resolveHref({ params }: Props) {
  const { parts } = await params
  const href = `/docs/api/${parts.join("/")}`
  if (parts.some((part) => part.includes("/")) || !routes.has(href)) notFound()
  return href
}

export async function generateMetadata(props: Props) {
  return toMetadata(resolveApiSeoPage(await resolveHref(props)))
}

export default async function Page(props: Props) {
  return <DocsPage href={await resolveHref(props)} />
}
