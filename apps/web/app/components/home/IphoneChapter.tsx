import { AppStore } from "../phone/AppStore"
import { PhoneScreen } from "../phone/PhoneScreen"
import { phoneMedia } from "../phone/phone-clips"
import { Chapter, ChapterCard, ChapterCards } from "./Chapter"
import { iphone, iphoneSections } from "./copy"

/**
 * What the iPhone app does. Each card shows a recording of the app, or its
 * screenshot, or its words alone.
 */
export function IphoneChapter({ mediaFor = phoneMedia }: { mediaFor?: typeof phoneMedia }) {
  return (
    <Chapter
      id="iphone"
      {...iphone}
      note={
        <>
          On the <AppStore />, for iOS 26 or later.
        </>
      }
    >
      <ChapterCards>
        {iphoneSections.map(({ id, ...section }) => {
          const media = mediaFor(id)
          return (
            <ChapterCard key={id} id={`iphone-${id}`} {...section}>
              {media ? <PhoneScreen media={media} surface="home" /> : null}
            </ChapterCard>
          )
        })}
      </ChapterCards>
    </Chapter>
  )
}
