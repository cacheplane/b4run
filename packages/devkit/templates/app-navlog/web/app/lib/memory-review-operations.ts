import { z } from "zod"
import {
  type Address,
  AGENT_PATH,
  addressOf,
  approvalSchema,
  describeApprove,
  itemQuery,
  itemSchema,
  type MemoryCandidate,
  PAGE_SIZE,
  readCandidates,
  readOwnerOnlyMessage,
  receiptSchema,
  revisionSchema,
  SCOPE_HEADER,
} from "./memory-candidates"

function snapshot(card: MemoryCandidate) {
  return JSON.stringify(card, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((key) => [key, v[key]]),
        )
      : v,
  )
}

const items = "/api/b4/store/items"
const json = { "content-type": "application/json" }
export const OWNER_ONLY = "Reviewing memories is reserved for the demo owner."
const changed = "This memory changed. Review it again before deciding."
const expired =
  "Approval recovery expired. The original outcome is unknown. Review any remaining candidate again."

export class ReviewError extends Error {
  constructor(
    readonly status: number,
    message?: string,
  ) {
    super(message)
  }
}

async function failure(response: Response) {
  const body = await response.json().catch(() => null)
  return new ReviewError(
    response.status,
    readOwnerOnlyMessage(body) ??
      (body?.error === "session_changed"
        ? "Your review session changed. Reload to continue."
        : undefined),
  )
}

const capability = z.object({
  v: z.literal(1),
  managedMemory: z.literal(true),
  approval: z.literal(true),
  conditionalWrites: z.literal(true),
  approvalVersion: z.literal(1),
  receiptRetentionMs: z.int().positive(),
})

export async function discoverReview(signal?: AbortSignal) {
  const response = await fetch(AGENT_PATH, { signal })
  if (!response.ok) throw await failure(response)
  const body = await response.json()
  const parsed = capability.safeParse(body?.capabilities?.["run.b4.store"])
  if (!parsed.success) return null
  return {
    scope: response.headers.get(SCOPE_HEADER),
    receiptRetentionMs: parsed.data.receiptRetentionMs,
  }
}

export async function listCandidates(signal?: AbortSignal, send = fetch) {
  const cards = new Map<string, MemoryCandidate>()
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const response = await send(`${items}/search`, {
      method: "POST",
      headers: json,
      signal,
      body: JSON.stringify({
        namespace_prefix: ["b4", "memory"],
        filter: { status: "candidate" },
        limit: PAGE_SIZE,
        offset,
      }),
    })
    if (!response.ok) throw await failure(response)
    const page = readCandidates(await response.json())
    for (const card of page) cards.set(itemQuery(addressOf(card)), card)
    if (page.length < PAGE_SIZE) return Array.from(cards.values())
  }
}

const intentSchema = z.strictObject({
  id: z.uuidv4(),
  request: approvalSchema,
  fingerprint: z.string(),
  createdAt: z.int(),
  expiresAt: z.int(),
})
type Intent = z.infer<typeof intentSchema>

type ReviewOptions = {
  scope: string
  receiptRetentionMs: number
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">
  send?: typeof fetch
}

export interface Decision {
  message: string | null
  // A fresh GET can replace just the changed card without reloading stale search results.
  replacement?: MemoryCandidate
}

export function createMemoryReview({
  scope,
  receiptRetentionMs,
  storage,
  send = fetch,
}: ReviewOptions) {
  const slot = `navlog.approval.v1.${scope}`
  const headers = { ...json, [SCOPE_HEADER]: scope }
  const fingerprint = (request: Intent["request"]) =>
    JSON.stringify([scope, request.namespace, request.key, request.if_revision])

  function pending() {
    const raw = storage.getItem(slot)
    if (raw === null) return null
    const intent = intentSchema.parse(JSON.parse(raw))
    if (intent.fingerprint !== fingerprint(intent.request))
      throw new Error("Stored approval request changed")
    return intent
  }

  function clear(intent: Intent) {
    if (pending()?.id === intent.id) storage.removeItem(slot)
  }

  async function inspect(address: Address) {
    const response = await send(items + itemQuery(address), { headers: { [SCOPE_HEADER]: scope } })
    if (response.status === 404) return null
    if (!response.ok) throw await failure(response)
    const item = itemSchema.parse(await response.json())
    if (itemQuery(item) !== itemQuery(address)) throw new Error("Unexpected item address")
    return { card: item.value, tag: revisionSchema.parse(response.headers.get("etag")) }
  }

  async function reconcile(intent: Intent, message = expired): Promise<Decision> {
    await inspect(intent.request)
    clear(intent)
    return { message }
  }

  async function approve(intent: Intent, recovering: boolean): Promise<Decision> {
    const response = await send(`${items}/approve`, {
      method: "POST",
      headers: { ...headers, "idempotency-key": intent.id },
      body: JSON.stringify(intent.request),
    })
    if (!response.ok) {
      if (response.status === 409) {
        const body = await response.json()
        if (body?.code === "receipt_expired") return reconcile(intent)
        if (body?.code === "idempotency_conflict") {
          return reconcile(
            intent,
            "The approval request changed. Review any remaining candidate again.",
          )
        }
        if (body?.code === "memory_invariant_conflict") {
          clear(intent)
          return {
            message:
              "Approval failed because active memories conflict. Resolve the conflict before retrying.",
          }
        }
        if (body?.code === "item_changed" || body?.code === "not_candidate") {
          clear(intent)
          return { message: changed }
        }
      }
      if (recovering && response.status === 404) {
        throw new ReviewError(404, "Approval receipt unavailable. Retry when access is restored.")
      }
      // No new decision can overwrite an ambiguous acknowledgement. A rejected
      // first attempt with a definitive client error did not commit.
      if (response.status >= 400 && response.status < 500 && !recovering) clear(intent)
      throw await failure(response)
    }
    const receipt = receiptSchema.parse(await response.json())
    const target = itemQuery(intent.request)
    if (
      receipt.item.namespace[2] !== intent.request.namespace[2] ||
      (receipt.action === "deduped"
        ? receipt.removed.length !== 1 || !receipt.removed.some((a) => itemQuery(a) === target)
        : itemQuery(receipt.item) !== target)
    )
      throw new Error("Unrelated approval receipt")
    // Receipt snapshots can be old, including on the first observed response.
    if (recovering || receipt.replayed) {
      await inspect(receipt.item)
      for (const previous of receipt.superseded) await inspect(previous)
    }
    clear(intent)
    return { message: describeApprove(receipt.action, receipt.superseded.length) }
  }

  return {
    hasPending: () => storage.getItem(slot) !== null,
    async recover(): Promise<Decision | null> {
      const intent = pending()
      if (!intent) return null
      const now = Date.now()
      if (
        now < intent.createdAt ||
        now >= Math.min(intent.expiresAt, intent.createdAt + receiptRetentionMs)
      )
        return reconcile(intent)
      // A deduped candidate is already gone. Recover by receipt BEFORE any GET.
      return approve(intent, true)
    },
    async decide(card: MemoryCandidate, decision: "approve" | "reject"): Promise<Decision> {
      if (pending()) throw new Error("Unsettled approval")
      const address = addressOf(card)
      const current = await inspect(address)
      if (current?.card.status !== "candidate") return { message: changed }
      if (snapshot(current.card) !== snapshot(card))
        return { message: changed, replacement: current.card }
      if (decision === "reject") {
        const response = await send(items, {
          method: "DELETE",
          headers: { ...headers, "if-match": current.tag },
          body: JSON.stringify(address),
        })
        if (response.status === 412) return { message: changed }
        if (response.status !== 204) throw await failure(response)
        return { message: null }
      }
      const createdAt = Date.now()
      const request = { ...address, if_revision: current.tag }
      const intent = {
        id: crypto.randomUUID(),
        request,
        fingerprint: fingerprint(request),
        createdAt,
        expiresAt: createdAt + receiptRetentionMs,
      }
      if (pending()) throw new Error("Unsettled approval")
      storage.setItem(slot, JSON.stringify(intent))
      return approve(intent, false)
    },
  }
}
