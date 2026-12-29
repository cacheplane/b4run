import { AUTHORS, type Author, type Post } from "./post-index"

/** "Oct 22, 2026", or "October 22, 2026" with `month: "long"`. */
export function formatPostDate(iso: string, month: "short" | "long" = "short"): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", {
    year: "numeric",
    month,
    day: "numeric",
    timeZone: "UTC",
  })
}

/** "Release 0.15.0" or "Essay". */
export function postKind(post: Post): string {
  return post.type === "release" ? `Release ${post.version}` : "Essay"
}

export function postAuthor(post: Post): Author {
  return (
    AUTHORS[post.author] ?? {
      name: "Brian Love",
      avatar: "/brand/brian.jpg",
      url: "https://github.com/blove",
    }
  )
}
