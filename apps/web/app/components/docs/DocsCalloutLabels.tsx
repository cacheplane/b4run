"use client"

import { createContext, type ReactNode, useContext } from "react"

/**
 * An untitled callout on a docs page is headed by its type ("Tip", "Warning"),
 * so its meaning never rests on colour alone; a titled one shows only its
 * title. The same Callout elsewhere (blog) gets no generic heading. The docs
 * layout mounts the provider, and Callout asks for the label.
 */
const DocsCalloutLabelsContext = createContext(false)

export function DocsCalloutLabelsProvider({ children }: { readonly children: ReactNode }) {
  return (
    <DocsCalloutLabelsContext.Provider value={true}>{children}</DocsCalloutLabelsContext.Provider>
  )
}

export function DocsCalloutLabel({ type }: { readonly type: "info" | "tip" | "warn" | "danger" }) {
  const docs = useContext(DocsCalloutLabelsContext)
  if (!docs) return null
  const labels = { info: "Info", tip: "Tip", warn: "Warning", danger: "Danger" }
  return <p data-callout-label>{labels[type]}</p>
}
