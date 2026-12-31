import type { MDXComponents } from "mdx/types"
import { BeforeAfter } from "./BeforeAfter"
import { Figure } from "./Figure"
import { ToolStepEndings } from "./lazy-figures"
import { FailedLabel } from "./release-0-15/FailedLabel"
import { SideBySide, SideBySidePane } from "./SideBySide"

/**
 * Components only blog posts can use; the post page adds them to the site's map
 * (mdx-components.tsx). Register a post's own figures here: client ones from
 * `lazy-figures.tsx`, server ones straight from the post's folder.
 */
export const blogMdxComponents: MDXComponents = {
  Figure,
  BeforeAfter,
  SideBySide,
  SideBySidePane,
  ToolStepEndings,
  FailedLabel,
}
