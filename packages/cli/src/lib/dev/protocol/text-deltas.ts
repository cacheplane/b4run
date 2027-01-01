import type { B4AgentStreamChunk } from "@b4run/ag-ui"

type Token = { type: "token"; data: string; messageId?: string }

function isText(chunk: B4AgentStreamChunk): chunk is Token {
  return chunk.type === "token" && typeof chunk.data === "string" && chunk.data.length > 0
}

// A model can fill its event queue much faster than the journal can commit one
// transaction per token. Drain adjacent text in bounded writes, including when
// the model has already finished before Stop arrives. Never wait for a slow
// producer to send another token before making the buffered prefix visible.
export async function* groupRunText(source: AsyncIterable<B4AgentStreamChunk>) {
  const reader = source[Symbol.asyncIterator]()
  let pending: ReturnType<typeof reader.next> | undefined
  try {
    for (;;) {
      const item = await (pending ?? reader.next())
      pending = undefined
      if (item.done) return
      const first = item.value
      if (!isText(first)) {
        yield first
        continue
      }
      let text = first.data
      let timer: ReturnType<typeof setTimeout> | undefined
      const deadline = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 16)
      })
      try {
        for (let count = 1; count < 32 && text.length < 4096; count++) {
          pending = reader.next()
          const next = await Promise.race([pending, deadline])
          // Keep the single outstanding read across a flush or a message boundary.
          if (!next || next.done || !isText(next.value) || next.value.messageId !== first.messageId)
            break
          if (text.length + next.value.data.length > 4096) break
          text += next.value.data
          pending = undefined
        }
      } catch (error) {
        yield { ...first, data: text }
        throw error
      } finally {
        clearTimeout(timer)
      }
      yield { ...first, data: text }
    }
  } finally {
    await reader.return?.()
  }
}
