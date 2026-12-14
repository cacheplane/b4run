import type { RuntimeStorageScope } from "@b4run/sdk/agent-protocol"
import { ProtocolError } from "./errors.js"

type Binding = Pick<RuntimeStorageScope, "threadId" | "generation">
const bindings = new WeakMap<Request, Binding>()

/** A socket keeps the incarnation it upgraded on. Keep this private and
 * independent of caller metadata so HTTP retries retain their fingerprints. */
export function bindRequestGeneration(request: Request, binding: Binding) {
  bindings.set(request, binding)
}

export function requestGeneration(request: Request, threadId: string) {
  const bound = bindings.get(request)
  // A fork binds its source only. The destination has a new UUID and scope.
  return bound?.threadId === threadId ? bound.generation : undefined
}

/** Recheck inside the owning read or mutation, after any asynchronous gates. */
export function assertRequestGeneration(request: Request, scope: Binding) {
  const expected = requestGeneration(request, scope.threadId)
  if (expected === undefined) return
  request.signal.throwIfAborted()
  if (scope.generation !== expected) throw new ProtocolError("stale_generation")
}
