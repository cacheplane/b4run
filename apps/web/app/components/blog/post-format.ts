import { AUTHORS, type Author, type Post } from "./post-index"

/** "Oct 22, 2026". */
export function formatPostDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  })
}

/** "Release 0.15.0", "Explainer" or "Tutorial". */
export function postKind(post: Pick<Post, "kind" | "version">): string {
  if (post.kind === "release") return `Release ${post.version}`
  return post.kind === "tutorial" ? "Tutorial" : "Explainer"
}

export function postAuthor(post: Pick<Post, "author">): Author {
  return AUTHORS[post.author] ?? AUTHORS.brian
}
