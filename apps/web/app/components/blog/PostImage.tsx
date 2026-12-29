import type { ImgHTMLAttributes } from "react"

/**
 * The pixel size of every image a post embeds, so the page keeps its room before
 * the file arrives. post-image.test.ts reads the files and fails when an image is
 * missing here or its size is wrong.
 */
export const POST_IMAGE_SIZES: Readonly<Record<string, readonly [number, number]>> = {
  "/blog/2026-09-23-b4-0-12-the-answer-the-user-sees/navlog-brief.webp": [1600, 1000],
  "/blog/2026-10-09-b4-0-14-show-your-work/navlog-activity.webp": [1600, 1000],
  "/blog/2026-10-19-first-class-copilotkit/turn-answer.webp": [962, 1500],
  "/blog/2026-10-19-first-class-copilotkit/turn-approval.webp": [896, 606],
  "/blog/2026-10-19-first-class-copilotkit/turn-expanded.webp": [896, 1136],
  "/blog/2026-10-19-first-class-copilotkit/turn-live.webp": [962, 1760],
}

interface PostImageProps extends ImgHTMLAttributes<HTMLImageElement> {
  /** The post's first image, which may be in view on load: it is not deferred. */
  readonly first: string | undefined
}

/** An image in a post's body. The file is already a sized WebP, so it is served as it is. */
export function PostImage({ first, src, alt = "", ...rest }: PostImageProps) {
  const size = typeof src === "string" ? POST_IMAGE_SIZES[src] : undefined
  return (
    // biome-ignore lint/performance/noImgElement: see above
    <img
      {...rest}
      src={src}
      alt={alt}
      {...(size ? { width: size[0], height: size[1] } : {})}
      {...(src === first ? {} : { loading: "lazy" as const })}
      decoding="async"
    />
  )
}
