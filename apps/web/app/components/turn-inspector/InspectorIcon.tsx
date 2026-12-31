import { Icon, type IconName } from "../ui/Icon"

const GLYPH = {
  previous: "chevronLeft",
  next: "chevronRight",
  first: "first",
  last: "last",
  play: "play",
  pause: "pause",
  tool: "code",
} as const satisfies Record<string, IconName>

/** Functional transport icons; the enclosing control provides its accessible name. */
export function InspectorIcon({ name }: { name: keyof typeof GLYPH }) {
  return <Icon name={GLYPH[name]} size="md" />
}
