import "@langchain/langgraph"
import { AsyncCaller } from "@langchain/core/utils/async_caller"
import { describe, expect, test } from "vitest"
import {
  createModelRequestCounter,
  modelCallFailure,
  recordModelCallFailure,
} from "../src/model-call-failure.ts"

describe("modelCallFailure", () => {
  test("finds the recorded error under its wrappers, and leaves it untouched", () => {
    const provider = new Error("500")
    const keys = Reflect.ownKeys(provider)
    recordModelCallFailure(provider, { model: "gpt-5.4-mini", attempts: 3 })
    const wrapped = new Error("outer", {
      cause: new Error("inner", { cause: provider }),
    })
    expect(modelCallFailure(wrapped)).toEqual({
      error: provider,
      model: "gpt-5.4-mini",
      attempts: 3,
    })
    expect(Reflect.ownKeys(provider)).toEqual(keys)
  })

  test("omits an attempt count it could not take", () => {
    const provider = new Error("500")
    recordModelCallFailure(provider, { model: "llama" })
    expect(modelCallFailure(provider)).toEqual({
      error: provider,
      model: "llama",
    })
  })

  test("is undefined for other errors, primitives and circular causes", () => {
    const circular = new Error("loop")
    circular.cause = circular
    for (const error of [new Error("x"), "x", null, undefined, circular])
      expect(modelCallFailure(error)).toBeUndefined()
  })
})

describe("createModelRequestCounter", () => {
  function counted(maxRetries: number) {
    const requests = createModelRequestCounter("openai")
    if (!requests) throw new Error("expected a counter")
    const caller = new AsyncCaller({ maxRetries, onFailedAttempt: requests.onFailedAttempt })
    return { requests, caller }
  }
  const failWith = (shape: object) => async () => {
    throw Object.assign(new Error("failed"), shape)
  }
  const caught = (promise: Promise<unknown>) => promise.catch((error: unknown) => error)

  test("counts each call's own requests, also when calls overlap", async () => {
    const { requests, caller } = counted(1)
    const call = async (shape: object) => {
      const count = requests.begin()
      const error = await caught(count.run(() => caller.call(failWith(shape))))
      return count.attempts(new Error("wrapped", { cause: error }))
    }
    expect(
      await Promise.all([call({ status: 503 }), call({ status: 401 }), call({ status: 503 })]),
    ).toEqual([2, 1, 2])
    expect(await call({ status: 503 })).toBe(2)
  })

  test("counts a retried request that was answered and then failed mid-stream", async () => {
    const { requests, caller } = counted(1)
    const count = requests.begin()
    let sent = 0
    await count.run(() =>
      caller.call(async () => {
        if (++sent === 1) throw Object.assign(new Error("failed"), { status: 503 })
      }),
    )
    expect(count.attempts(new TypeError("terminated"))).toBe(2)
  })

  test("reports no count for an error raised before a request", async () => {
    const { requests } = counted(1)
    const count = requests.begin()
    const error = await caught(count.run(failWith({})))
    expect(count.attempts(error)).toBeUndefined()
  })

  test("survives an error whose cause cannot be read", async () => {
    const { requests, caller } = counted(0)
    const count = requests.begin()
    await caught(count.run(() => caller.call(failWith({ status: 503 }))))
    const hostile = Object.defineProperty(new Error("x"), "cause", {
      get() {
        throw new Error("no")
      },
    })
    expect(count.attempts(hostile)).toBe(2)
    expect(modelCallFailure(hostile)).toBeUndefined()
  })

  test.each(["mistral", "ollama"])("does not count %s, which bypasses it", (provider) => {
    expect(createModelRequestCounter(provider)).toBeUndefined()
  })
})
