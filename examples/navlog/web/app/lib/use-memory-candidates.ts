"use client"
import { useAgent } from "@copilotkit/react-core/v2"
import { useCallback, useEffect, useRef, useState } from "react"
import type { MemoryCandidate } from "./memory-candidates"
import {
  createMemoryReview,
  discoverReview,
  listCandidates,
  OWNER_ONLY,
  ReviewError,
} from "./memory-review-operations"

/**
 * How long a transient outcome line stays on screen, in ms.
 *
 * It needs a timer at all because the row it describes is gone by the time it
 * appears: approving the only candidate empties the panel, and a message
 * anchored to a list that is now empty would otherwise sit there forever (or,
 * if the panel simply stopped rendering, be swallowed entirely — which is the
 * one outcome the plan is explicit about not swallowing). Long enough to read
 * a short sentence you were not looking for, short enough that the rail is
 * quiet again before you next glance at it.
 */
export const OUTCOME_LIFETIME_MS = 8000

/** Shown when a read fails for a reason that is not "the server is down". */
export const LOAD_FAILURE_NOTICE = "Couldn’t load memory candidates."

export const DECISION_FAILURE_NOTICE = "Couldn’t confirm that decision."
const pendingNotice = "Couldn’t confirm the approval. Retry to check its outcome."

export interface MemoryCandidatesState {
  readonly candidates: readonly MemoryCandidate[]
  readonly isBusy: boolean
  readonly outcome: string | null
  readonly loadFailure: string | null
  readonly approve: (card: MemoryCandidate) => void
  readonly reject: (card: MemoryCandidate) => void
  readonly retry?: () => void
}

export function useMemoryCandidates(): MemoryCandidatesState {
  const { agent } = useAgent()
  const [candidates, setCandidates] = useState<readonly MemoryCandidate[]>([])
  const [outcome, setOutcome] = useState<string | null>(null)
  const [loadFailure, setLoadFailure] = useState<string | null>(null)
  const [isBusy, setIsBusy] = useState(false)
  const [retryable, setRetryable] = useState(false)
  const review = useRef<ReturnType<typeof createMemoryReview> | null>(null)
  const ticket = useRef(0)
  const writing = useRef(false)

  const refresh = useCallback(async (current: () => boolean, signal?: AbortSignal) => {
    try {
      const cards = await listCandidates(signal)
      if (current()) {
        setCandidates(cards)
        setLoadFailure(null)
      }
    } catch (error) {
      if (current())
        setLoadFailure(
          error instanceof ReviewError && error.status === 502 ? null : LOAD_FAILURE_NOTICE,
        )
    }
  }, [])

  const failed = useCallback((error: unknown) => {
    const pending = review.current?.hasPending() ?? false
    setRetryable(pending)
    setLoadFailure(
      error instanceof ReviewError && error.message
        ? error.message
        : pending
          ? pendingNotice
          : DECISION_FAILURE_NOTICE,
    )
  }, [])

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (writing.current) return
      const read = ++ticket.current
      const current = () => read === ticket.current && !signal?.aborted
      try {
        const info = await discoverReview(signal)
        if (!current()) return
        review.current = null
        setRetryable(false)
        if (!info) {
          setCandidates([])
          setLoadFailure("Memory review is unavailable.")
          return
        }
        if (info.scope) {
          review.current = createMemoryReview({
            ...info,
            scope: info.scope,
            storage: sessionStorage,
          })
          if (review.current.hasPending()) {
            writing.current = true
            setIsBusy(true)
            try {
              const decision = await review.current.recover()
              if (current()) setOutcome(decision?.message ?? null)
            } catch (error) {
              if (current()) failed(error)
              return
            } finally {
              writing.current = false
              if (current()) setIsBusy(false)
            }
          }
        }
        if (current()) await refresh(current, signal)
      } catch (error) {
        if (current())
          setLoadFailure(
            error instanceof ReviewError && error.status === 502 ? null : LOAD_FAILURE_NOTICE,
          )
      }
    },
    [failed, refresh],
  )

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => {
      controller.abort()
      ticket.current++
    }
  }, [load])

  useEffect(() => {
    const subscription = agent.subscribe({
      onRunFinishedEvent: () => {
        void load()
      },
    })
    return () => subscription.unsubscribe()
  }, [agent, load])

  useEffect(() => {
    if (outcome === null) return
    const id = setTimeout(() => setOutcome(null), OUTCOME_LIFETIME_MS)
    return () => clearTimeout(id)
  }, [outcome])

  const decide = async (card: MemoryCandidate, action: "approve" | "reject") => {
    if (writing.current || retryable) return
    setOutcome(null)
    if (!review.current) {
      setLoadFailure(OWNER_ONLY)
      return
    }
    const read = ++ticket.current
    const current = () => read === ticket.current
    writing.current = true
    setIsBusy(true)
    setLoadFailure(null)
    try {
      const result = await review.current.decide(card, action)
      if (!current()) return
      setOutcome(result.message)
      const { replacement } = result
      if (replacement) {
        setCandidates((cards) => cards.map((c) => (c === card ? replacement : c)))
      } else {
        await refresh(current)
      }
    } catch (error) {
      if (current()) failed(error)
    } finally {
      writing.current = false
      if (current()) setIsBusy(false)
    }
  }
  return {
    candidates,
    isBusy,
    outcome,
    loadFailure,
    approve: (card) => void decide(card, "approve"),
    reject: (card) => void decide(card, "reject"),
    ...(retryable ? { retry: () => void load() } : {}),
  }
}
