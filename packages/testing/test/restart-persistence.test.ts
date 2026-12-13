import { fileURLToPath } from "node:url"
import { expect, it } from "vitest"
import { createAimock, createSubprocessApp, script } from "../src/index.js"

const appRoot = fileURLToPath(new URL("./fixtures/probe-app", import.meta.url))

it("persists thread state across a real b4 dev process restart (Layer C)", async () => {
  const mock = await createAimock({
    fixtures: script().user("remember the number 42").replies("Got it, 42.").build(),
  })
  const env = { OPENAI_BASE_URL: mock.baseUrl, OPENAI_API_KEY: "test-not-used" }

  // --- process #1: create a thread and run one turn ---
  const app1 = await createSubprocessApp({ appRoot, env })
  let threadId: string, runId: string
  try {
    const created = await fetch(new URL("/threads", app1.baseUrl), {
      method: "POST",
      body: "{}",
      headers: { "content-type": "application/json" },
    })
    expect(created.status).toBe(200)
    threadId = ((await created.json()) as { thread_id: string }).thread_id
    const run = await fetch(new URL("/runs/wait", app1.baseUrl), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        thread_id: threadId,
        agent_id: "/chat#agent",
        input: { messages: [{ role: "user", content: "remember the number 42" }] },
      }),
    })
    expect(run.status, await run.clone().text()).toBe(200)
    const response = (await run.json()) as { run: { run_id: string; status: string } }
    expect(response.run.status).toBe("success")
    runId = response.run.run_id
  } finally {
    await app1.close()
  }

  // --- process #2: fresh process, same appRoot/sqlite — state must survive ---
  const app2 = await createSubprocessApp({ appRoot, env })
  try {
    const stateRes = await fetch(new URL(`/threads/${threadId}`, app2.baseUrl))
    expect(stateRes.status).toBe(200)
    const state = await stateRes.json()
    expect(state).toMatchObject({
      status: "idle",
      metadata: { b4: { run: { runId, status: "success" }, turn: { state: "completed" } } },
      messages: expect.arrayContaining([
        expect.objectContaining({ role: "user", content: "remember the number 42" }),
      ]),
    })
    const persisted = await fetch(new URL(`/runs/${runId}/wait`, app2.baseUrl))
    expect(persisted.status).toBe(200)
    expect(await persisted.text()).toContain("Got it, 42.")
    expect(mock.getRequests()).toHaveLength(1)
  } finally {
    await app2.close()
    await mock.close()
  }
}, 180_000)
