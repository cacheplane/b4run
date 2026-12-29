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
