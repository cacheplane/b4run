"use client"

import { BrandLogo } from "./components/BrandLogo"
import { ErrorPage } from "./components/ErrorPage"
import { hanken, jetbrainsMono } from "./fonts"
import "./globals.css"

interface Props {
  readonly error: unknown
  readonly retry: () => void
}

/**
 * The root layout itself failed, so this replaces the whole document. It brings
 * its own styles and fonts, and only the logo of the header: anything more could
 * be what broke.
 */
export default function GlobalError({ error, retry }: Props) {
  return (
    <html lang="en" className={`${hanken.variable} ${jetbrainsMono.variable}`}>
      <body>
        <title>Something went wrong | B4.run</title>
        <header className="border-b border-rule">
          <div data-ui="container" className="flex h-[63px] items-center">
            <BrandLogo variant="dark" />
          </div>
        </header>
        <ErrorPage error={error} retry={retry} />
      </body>
    </html>
  )
}
