import type { Metadata } from "next"
import type { ReactNode } from "react"

export const metadata: Metadata = {
  title: { default: "Blog", template: "%s | B4.run Blog" },
  description:
    "Notes from building B4.run: releases, how the framework works, and what we learned building agents with it.",
  alternates: {
    types: { "application/rss+xml": "/blog/rss.xml" },
  },
}

export default function BlogLayout({ children }: { children: ReactNode }) {
  return <>{children}</>
}
