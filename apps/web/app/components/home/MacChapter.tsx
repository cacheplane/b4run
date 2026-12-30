import Image from "next/image"
import { ClipFilm } from "../framework/ClipFilm"
import { SiteLink } from "../ui/SiteLink"
import { ApprovalDemo } from "./ApprovalDemo"
import { Chapter, ChapterCard, ChapterCards } from "./Chapter"
import { mac, macSections } from "./copy"
import styles from "./home.module.css"
import { MAC_CLIP_SIZE, MAC_CLIPS, type MacClipId, type MacMedia, macMedia } from "./mac-clips"

function MacScreen({ id, media }: { readonly id: MacClipId; readonly media: MacMedia | null }) {
  if (media?.kind === "film") {
    const { alt, label } = MAC_CLIPS[id]
    return (
      <ClipFilm
        name={`mac-${id}`}
        label={label}
        alt={alt}
        file={media.file}
        size={MAC_CLIP_SIZE}
        surface="home"
        className={styles.macFilm}
      />
    )
  }
  // A request that can be answered says more than a still of one.
  if (id === "attended") return <ApprovalDemo />
  if (!media) return null
  const { src, alt, size } = media
  return (
    <div data-ui="frame" className={styles.macShot}>
      <Image
        src={src}
        alt={alt}
        width={size.width}
        height={size.height}
        sizes="(max-width: 767px) 100vw, 520px"
      />
    </div>
  )
}

/** What the Mac app does. Each card shows a recording of it, or what stands in for one. */
export function MacChapter({ mediaFor = macMedia }: { mediaFor?: typeof macMedia }) {
  return (
    <Chapter id="mac" title={mac.title} lead={mac.lead}>
      <ChapterCards>
        {macSections.map(({ id, ...section }) => {
          const media = mediaFor(id)
          return (
            <ChapterCard key={id} id={`mac-${id}`} {...section}>
              {media || id === "attended" ? <MacScreen id={id} media={media} /> : null}
            </ChapterCard>
          )
        })}
      </ChapterCards>
      <p className={styles.exit}>
        <SiteLink href={mac.link.href} data-ui="text-link" data-cta-id={mac.link.ctaId}>
          {mac.link.label}
        </SiteLink>
      </p>
    </Chapter>
  )
}
