import sources from "../homepage/tour/tour-sources.json"
import { ReplayWindow } from "./ReplayWindow"
import { WindowPicture } from "./WindowPicture"

/** The app's own code colours, applied to a tested source file. */
const TOKEN =
  /(\/\*\*[\s\S]*?\*\/)|(`[^`]*`|"[^"]*")|\b(export|default|async|readonly|return)\b|\b(string)\b/g

function AppCode({ code }: { readonly code: string }) {
  const parts: React.ReactNode[] = []
  let end = 0
  for (const match of code.matchAll(TOKEN)) {
    if (match.index > end) parts.push(code.slice(end, match.index))
    const kind = match[1] ? "comment" : match[2] ? "string" : match[3] ? "keyword" : "type"
    parts.push(
      <span key={match.index} data-token={kind}>
        {match[0]}
      </span>,
    )
    end = match.index + match[0].length
  }
  parts.push(code.slice(end))
  return <>{parts}</>
}

/**
 * The Mac app, drawn from its own source: 240 / fluid / 300 columns, a 52px top
 * row, and its sizes and words. The sidebar and Background follow b4app
 * docs/screenshots/mac-window-light.png; the thread follows D-391, D-393 and
 * D-399 (ThreadCardView, FieldPickers), which that screenshot predates.
 * One image to assistive technology; nothing inside is a control.
 *
 * `replay` adds a control under it that plays the run which ends in this picture.
 */
export function AppWindow({ replay }: { readonly replay?: boolean }) {
  const code = <AppCode code={sources.greet.trimEnd()} />
  return replay ? <ReplayWindow code={code} /> : <WindowPicture code={code} />
}
