import type { ModelLike } from "./distill.js"

/** Isolate provider accessors so a broken field can't hide a valid sibling or fail a batch. */
function readField(value: unknown, key: string): unknown {
  if (!value || typeof value !== "object") return undefined
  try {
    return Reflect.get(value, key)
  } catch {
    return undefined
  }
}

class TokenCount {
  private total: number | null = null
  private reported = 0

  add(value: unknown): void {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return
    const sum = (this.total ?? 0) + value
    if (!Number.isSafeInteger(sum)) return
    this.total = sum
    this.reported++
  }

  summary(invocations: number) {
    return { total: this.total, missing: invocations - this.reported }
  }
}

/** One CLI pass. Keep only counts, even when a provider returns malformed metadata. */
export class DistillUsage {
  private invocations = 0
  private readonly input = new TokenCount()
  private readonly output = new TokenCount()

  track(model: ModelLike): ModelLike {
    return {
      invoke: async (prompt) => {
        // A rejection still counts. A reply still counts if parsing or committing fails.
        this.invocations++
        const message = await model.invoke(prompt)
        const metadata = readField(message, "usage_metadata")
        this.input.add(readField(metadata, "input_tokens"))
        this.output.add(readField(metadata, "output_tokens"))
        return message
      },
    }
  }

  summary() {
    return {
      invocations: this.invocations,
      inputTokens: this.input.summary(this.invocations),
      outputTokens: this.output.summary(this.invocations),
    }
  }
}
