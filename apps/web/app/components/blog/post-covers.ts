import type { Post } from "./post-index"

export const COVERS = ["records", "stack", "flow", "grid", "orbit", "split"] as const

export type Cover = (typeof COVERS)[number]

/** 32-bit FNV-1a. */
function hashSlug(slug: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < slug.length; i++) {
    hash = Math.imul(hash ^ slug.charCodeAt(i), 0x01000193)
  }
  return hash >>> 0
}

/** Frontmatter cover, else a stable pick from the slug. */
export function coverFor(post: Pick<Post, "slug" | "cover">): Cover {
  return post.cover ?? (COVERS[hashSlug(post.slug) % COVERS.length] as Cover)
}
