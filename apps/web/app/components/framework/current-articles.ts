import { readFileSync } from "node:fs"
import { join } from "node:path"
import { webContentRoot } from "../../../lib/content-root"
import type { Post } from "../blog/post-index"

/** Things a post may describe that B4 and its examples no longer have. */
const RETIRED = [
  // The navlog example's weather subagent; tools compute the weather facts now.
  /\bweather\b[^.\n]{0,60}\bsubagents?\b/i,
  /\bsubagents?\b[^.\n]{0,20}\bweather\b/i,
  // A model id the provider has shut down.
  /\bgpt-5-mini\b/,
]

/** Whether a post's source still describes B4 as it is, so this page may send readers to it. */
export function isCurrentArticle(source: string): boolean {
  return RETIRED.every((pattern) => !pattern.test(source))
}

/** The first `count` posts whose source is current, in the order given. */
export function currentArticles(
  posts: readonly Post[],
  count: number,
  read = (post: Post) => readFileSync(join(webContentRoot(), "blog", post.sourceFile), "utf8"),
): readonly Post[] {
  return posts.filter((post) => isCurrentArticle(read(post))).slice(0, count)
}
