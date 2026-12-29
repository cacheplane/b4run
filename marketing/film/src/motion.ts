// Adapted from Cinetic 3.0 (see CINETIC-LICENSE).

/** A zoom by a constant ratio: linear in the logarithm, so it never rushes at one end. */
export const logMix = (p: number, from: number, to: number) => {
  const a = Math.max(1e-3, from)
  const b = Math.max(1e-3, to)
  return a * (b / a) ** p
}

/**
 * Exponential approach: progress 0..1 that covers half the remaining distance
 * every `halfLife` from `start`. Begins at full speed, for something that
 * arrives already moving.
 */
export const approach = (t: number, start: number, halfLife: number) =>
  t <= start ? 0 : 1 - 0.5 ** ((t - start) / Math.max(1e-3, halfLife))

// (1 + x) e^-x = 0.5 at x = 1.6783: the critically damped curve's half-way point.
const CRIT_HALF = 1.6783469900166608

/**
 * Critically damped settle from rest: half-way after `halfLife`, no overshoot,
 * zero speed at the start, an exponential tail. 99 % at about 4 half-lives.
 */
export const settle = (t: number, start: number, halfLife: number) => {
  if (t <= start) return 0
  const x = ((t - start) * CRIT_HALF) / Math.max(1e-3, halfLife)
  return 1 - (1 + x) * Math.exp(-x)
}

/**
 * A value that follows targets set at times, `[[time, value], ...]`; the first is
 * where it starts. A new target taken mid-move bends the path with no jump in speed.
 */
export const follow = (
  t: number,
  targets: readonly (readonly [number, number])[],
  halfLife: number,
) => {
  let value = targets[0]?.[1] ?? 0
  for (let i = 1; i < targets.length; i++) {
    const [at, to] = targets[i] ?? [0, 0]
    value += (to - (targets[i - 1]?.[1] ?? 0)) * settle(t, at, halfLife)
  }
  return value
}

export const mix = (p: number, from: number, to: number) => from + (to - from) * p
export const clamp = (p: number) => Math.min(1, Math.max(0, p))
/** 1 between two times, with a settle at each end. */
export const during = (t: number, from: number, to: number, halfLife: number) =>
  settle(t, from, halfLife) - settle(t, to, halfLife)
