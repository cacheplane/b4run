import type { Metadata } from "next"
import { BRAND_KIT_PATH } from "./components/site-links"
import { Button } from "./components/ui/Button"
import { SiteLink } from "./components/ui/SiteLink"

export const metadata: Metadata = {
  title: "Page not found",
  description: "We couldn't find that page. Try the docs, blog, or the homepage.",
}

export default function NotFound() {
  return (
    <main id="content" tabIndex={-1} data-not-found className="flex-1">
      <section data-ui="section">
        <div data-ui="container">
          <h1 className="text-section">We couldn't find that page.</h1>
          <p className="mt-5 max-w-[48ch] text-lede text-ink-muted">
            The page may have moved, or the link you followed is out of date. Try one of these
            instead.
          </p>
          <ul className="mt-8 flex flex-col items-start gap-x-6 gap-y-2 sm:flex-row sm:flex-wrap sm:items-center">
            <li>
              <Button href="/">Go to the home page</Button>
            </li>
            <li>
              <SiteLink href="/docs/getting-started" data-ui="text-link">
                Read the docs
              </SiteLink>
            </li>
            <li>
              <SiteLink href="/blog" data-ui="text-link">
                Latest from the blog
              </SiteLink>
            </li>
            <li>
              <SiteLink href={BRAND_KIT_PATH} download data-ui="text-link">
                Download brand kit
              </SiteLink>
            </li>
          </ul>
        </div>
      </section>
    </main>
  )
}
