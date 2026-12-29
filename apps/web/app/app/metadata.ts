import type { Metadata } from "next"
import { SOCIAL_CARD, SOCIAL_IMAGE, SOCIAL_SITE_NAME } from "../seo/social"

/**
 * Metadata for an Agent Workspace page: out of the index, with its own sharing
 * card. Without one a page inherits the root layout's, which is the framework's.
 */
export function appMetadata(page: {
  readonly path: `/app/${string}`
  readonly title: string
  readonly description: string
}): Metadata {
  const { path, title, description } = page
  return {
    title,
    description,
    robots: { index: false, follow: false },
    openGraph: {
      type: "website",
      url: `https://b4.run${path}`,
      siteName: SOCIAL_SITE_NAME,
      title,
      description,
      images: [SOCIAL_IMAGE],
    },
    twitter: { card: SOCIAL_CARD, title, description, images: [SOCIAL_IMAGE] },
  }
}
