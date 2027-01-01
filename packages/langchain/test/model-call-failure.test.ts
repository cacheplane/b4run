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

  test("counts every request of a call that runs out of retries, per call", async () => {
    const { requests, caller } = counted(1)
    for (let call = 0; call < 2; call++) {
      const attempts = requests.start()
      const error = await caller.call(failWith({ status: 503 })).catch((e: unknown) => e)
      expect(attempts(new Error("wrapped", { cause: error }))).toBe(2)
    }
  })

  test("keeps LangChain's fail-fast verdict", async () => {
    const { requests, caller } = counted(3)
    const attempts = requests.start()
    const error = await caller.call(failWith({ status: 401 })).catch((e: unknown) => e)
    expect(attempts(error)).toBe(1)
  })

  test("counts an answered request that then failed mid-stream", async () => {
    const { requests, caller } = counted(1)
    const attempts = requests.start()
    let sent = 0
    await caller.call(async () => {
      if (++sent === 1) throw Object.assign(new Error("failed"), { status: 503 })
    })
    expect(attempts(new TypeError("terminated"))).toBe(2)
  })

  test.each(["mistral", "ollama"])("does not count %s, which bypasses it", (provider) => {
    expect(createModelRequestCounter(provider)).toBeUndefined()
  })
})
