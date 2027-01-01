/** A run observed an owned cooperative Stop after its active work settled. */
export class CooperativeStopError extends Error {
  constructor(reason = "Run stopped") {
    super(reason)
    this.name = "CooperativeStopError"
  }
}

export function isCooperativeStop(error: unknown): error is CooperativeStopError {
  try {
    return error instanceof CooperativeStopError
  } catch {
    // `instanceof` throws for a revoked Proxy, and anything can be thrown.
    return false
  }
}
