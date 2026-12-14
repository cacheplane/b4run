import type { RuntimeMaintenanceRecord, RuntimeTeardown } from "@b4run/sdk/agent-protocol"
import type { SandboxManager } from "./sandbox-manager.js"

const escalation = 7 * 24 * 60 * 60 * 1000

/** Provider calls are idempotent and generation-specific. A crashed worker
 * releases its claim by expiry. No SQL transaction spans external work. */
export function createTeardownWorker(storage: RuntimeTeardown, manager: SandboxManager) {
  let timer: ReturnType<typeof setInterval> | undefined
  let running: Promise<void> | undefined
  let closed = false
  async function drain() {
    for (const { jobId, generation, token } of await storage.due(Date.now())) {
      if (closed) return
      const job = JSON.parse(token) as RuntimeMaintenanceRecord
      const { attempts, createdAt } = job.payload as { attempts: number; createdAt: number }
      const claim = {
        ...job,
        payload: {
          attempts: attempts + 1,
          createdAt,
          nextAttempt: Date.now() + 60000,
          lease: crypto.randomUUID(),
        },
      }
      if (!(await storage.replace(generation, jobId, token, claim))) continue
      const key = "protocol-" + generation
      let done = false
      try {
        manager.forgetStagedWorkspace(key)
        await manager.destroyThread(key)
        manager.completeDelete(key)
        done = true
      } catch {
        console.warn(
          "[b4] Workspace teardown pending",
          jobId,
          Date.now() - createdAt >= escalation ? "operator attention required" : "will retry",
        )
      }
      const delay = Math.min(3600000, 1000 * 2 ** Math.min(attempts, 12))
      await storage.replace(generation, jobId, JSON.stringify(claim), {
        ...job,
        status: done ? "complete" : "pending",
        payload: { attempts: attempts + 1, createdAt, nextAttempt: Date.now() + delay },
      })
    }
  }
  function wake() {
    if (closed || running) return
    running = drain()
      .catch(() => console.warn("[b4] Unable to process workspace teardown queue"))
      .finally(() => {
        running = undefined
      })
  }
  return {
    wake,
    start() {
      timer = setInterval(wake, 1000)
      ;(timer as { unref?: () => void }).unref?.()
      wake()
    },
    async close() {
      if (timer) clearInterval(timer)
      await running
      closed = true
    },
  }
}
