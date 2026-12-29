import type { ReactNode } from "react"

/** A word this long may not fit the 192px outline; anything shorter stays whole. */
const LONG_WORD = 20

/**
 * Lets a long path or identifier wrap at a sensible point: after "/", ".", "_"
 * or "(", or before a camelCase hump. Shorter words are kept whole, since
 * browsers otherwise break "/AGENTS.md" after its slash. The result is one
 * element, so a flex row treats the label as one item.
 */
export function breakable(label: string): ReactNode {
  if (!/[/._(]|[a-z][A-Z]/.test(label)) return label
  return (
    <span>
      {label.split(/(\s+)/).map((word, w) => {
        const parts =
          word.length > LONG_WORD ? word.split(/(?<=[/._(])(?=\w)|(?<=[a-z])(?=[A-Z])/) : [word]
        if (parts.length === 1)
          return /\S\/|\/\S/.test(word) ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: words are positional
            <span key={w} className="whitespace-nowrap">
              {word}
            </span>
          ) : (
            word
          )
        return parts.flatMap((part, i) =>
          // biome-ignore lint/suspicious/noArrayIndexKey: segments are positional
          i === 0 ? [part] : [<wbr key={`${w}-${i}`} />, part],
        )
      })}
    </span>
  )
}
