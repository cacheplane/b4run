import { vi } from "vitest"

/** One `Element.animate` call, as a test sees it. jsdom has no Web Animations. */
export interface StubbedAnimation {
  readonly target: Element
  readonly from: Keyframe
  readonly to: Keyframe
  readonly options: KeyframeAnimationOptions
  cancelled: boolean
}

/** Records every animation started until `restore`. Not used by the site. */
export function stubAnimate() {
  const started: StubbedAnimation[] = []
  Element.prototype.animate = vi.fn(function (
    this: Element,
    keyframes: Keyframe[],
    options: KeyframeAnimationOptions,
  ) {
    const run: StubbedAnimation = {
      target: this,
      from: keyframes[0] ?? {},
      to: keyframes.at(-1) ?? {},
      options,
      cancelled: false,
    }
    started.push(run)
    return {
      cancel: () => {
        run.cancelled = true
      },
    }
  }) as unknown as typeof Element.prototype.animate
  return {
    started,
    /** The animations nothing has stopped. */
    live: () => started.filter((run) => !run.cancelled),
    restore: () => {
      Reflect.deleteProperty(Element.prototype, "animate")
    },
  }
}

export type AnimateStub = ReturnType<typeof stubAnimate>
