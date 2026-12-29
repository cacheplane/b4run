import { Hanken_Grotesk, JetBrains_Mono } from "next/font/google"

/** The site's faces, shared by the root layout and the global error page. Only
 *  the normal Hanken face is preloaded: it sets the first text on every page. */
export const hanken = Hanken_Grotesk({
  subsets: ["latin"],
  variable: "--font-hanken",
  display: "swap",
})

// The true italic. It registers under the same family name as the face above, so
// `font-style: italic` finds it without a variable of its own, and it is a
// separate call because one call would preload both. 400 is the only weight the
// site sets in italic. Importing this file is enough; nothing reads the export.
export const hankenItalic = Hanken_Grotesk({
  subsets: ["latin"],
  style: ["italic"],
  weight: "400",
  display: "swap",
  preload: false,
})

// Not preloaded: it would compete with the text face and the page's own content
// for a phone's first bytes. A metric-adjusted fallback is Arial, which is
// proportional. A real monospace fallback has the same advance width, so the
// swap does not move text.
export const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  fallback: ["ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
})
