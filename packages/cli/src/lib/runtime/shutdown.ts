type ShutdownStep = () => void | Promise<void>

/** Preserve dependency order even after a failure. A failed worker can
 * still hold a connection, and a failed connection can still hold a lease. */
export async function runShutdownSteps(...steps: readonly ShutdownStep[]): Promise<void> {
  const errors: unknown[] = []
  for (const step of steps) {
    try {
      await step()
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length === 1) throw errors[0]
  if (errors.length) throw new AggregateError(errors, "Runtime shutdown failed")
}
