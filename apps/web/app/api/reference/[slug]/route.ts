import { index } from "../../../../lib/api/read.mjs"
import { API_REFERENCE_PAGES } from "../../../components/docs/api-reference-pages"

export const dynamic = "force-static"

export function generateStaticParams() {
  return API_REFERENCE_PAGES.map(({ href }) => ({ slug: href.slice("/docs/api/".length) }))
}

/** The tree requests only opened packages. Do not expose detail files or docs here. */
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const page = API_REFERENCE_PAGES.find((p) => p.href === `/docs/api/${slug}`)
  if (!page) return new Response(null, { status: 404 })
  return Response.json(
    index.entries
      .filter((e) => e.packageName === page.surfaceName)
      .map(({ href, importPath }) => ({
        href,
        importPath,
        symbols: index.symbols
          .filter((s) => s.importPath === importPath)
          .sort((a, b) => a.name.localeCompare(b.name, "en"))
          .map(({ name, kind, href }) => ({ name, kind, href })),
      })),
  )
}
