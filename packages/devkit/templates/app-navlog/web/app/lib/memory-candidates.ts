import { z } from "zod"

export const AGENT_PATH = "/api/b4/agents/%2Fnavlog%23agent"
export const SCOPE_HEADER = "x-navlog-review-scope"
export const PAGE_SIZE = 50

const prefix = [z.literal("b4"), z.literal("memory")] as const
export const addressSchema = z.strictObject({
  namespace: z.tuple([...prefix, z.string().min(1)]),
  key: z.string(),
})
export type Address = z.infer<typeof addressSchema>
export const revisionSchema = z.string().regex(/^"[^"\s]+"$/)
export const approvalSchema = addressSchema.extend({ if_revision: revisionSchema })
export const searchSchema = z.strictObject({
  namespace_prefix: z.tuple(prefix),
  filter: z.strictObject({ status: z.literal("candidate") }),
  limit: z.int().min(1).max(PAGE_SIZE),
  offset: z.int().nonnegative(),
})

export function itemQuery({ namespace, key }: Address) {
  const query = new URLSearchParams()
  for (const part of namespace) query.append("namespace", part)
  query.append("key", key)
  return `?${query.toString()}`
}

// Keep the complete public record, including fields the panel does not render.
// A change in structured data invalidates a decision even if the text is identical.
const recordSchema = z.looseObject({
  id: z.string(),
  namespace: z.string(),
  content: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  status: z.enum(["candidate", "active", "superseded"]),
  tags: z.array(z.string()).optional(),
  confidence: z.number().optional(),
})
export type MemoryCandidate = z.infer<typeof recordSchema>

export const itemSchema = addressSchema
  .extend({
    value: recordSchema,
    created_at: z.string(),
    updated_at: z.string(),
  })
  .refine(
    ({ key, namespace, created_at, updated_at, value }) =>
      key === value.id &&
      namespace[2] === value.namespace &&
      created_at === value.createdAt &&
      updated_at === value.updatedAt,
  )

export const receiptSchema = z.object({
  item: itemSchema.refine((item) => item.value.status === "active"),
  action: z.enum(["activated", "superseded", "deduped"]),
  superseded: z.array(itemSchema.refine((item) => item.value.status === "superseded")),
  removed: z.array(addressSchema),
  replayed: z.boolean(),
})

export function addressOf(card: MemoryCandidate): Address {
  return { namespace: ["b4", "memory", card.namespace], key: card.id }
}

const candidatesSchema = z.object({
  items: z.array(itemSchema.refine((item) => item.value.status === "candidate")),
})
export function readCandidates(body: unknown) {
  return candidatesSchema.parse(body).items.map((item) => item.value)
}

/** What `POST …/approve` did, as the server reports it. */
export type ApproveAction = "activated" | "superseded" | "deduped"

/** The line an approve is worth, if any: "Replaced 1 earlier memory." / "… 2 earlier memories." */
export function describeApprove(action: ApproveAction, supersededCount: number): string | null {
  if (action === "deduped") return "Already remembered — nothing changed."
  if (action !== "superseded" || supersededCount === 0) {
    // A plain activation says nothing: the row disappearing from the list
    // is the feedback, and a line confirming what the click obviously
    // did is the kind of noise that makes a panel easy to stop reading.
    return null
  }
  const noun = supersededCount === 1 ? "memory" : "memories"
  return `Replaced ${supersededCount} earlier ${noun}.`
}

/** The proxy's owner-only refusal message (`{ error: "owner_only", message }`), or null. */
export function readOwnerOnlyMessage(body: unknown): string | null {
  const parsed = body as { error?: unknown; message?: unknown } | null
  return parsed?.error === "owner_only" && typeof parsed.message === "string"
    ? parsed.message
    : null
}
