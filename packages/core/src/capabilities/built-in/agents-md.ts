import { pureResolve } from "@b4run/sdk/pure"
import type { CapabilityMarker, MarkerFs, PromptFragment } from "../types.js"

const MAX_MEMORY_BYTES = 64 * 1024
const MEMORY_HEADER = `# Memory

The block below is the live contents of \`workspace/AGENTS.md\`, re-read on every turn. This IS your persistent memory — do NOT re-read this file with any tool; the content here is always current. Update it by calling \`writeFile({ path: "AGENTS.md", content: "..." })\` when you learn something worth remembering.

---`
/** For an agent that can edit files but not write them whole. */
const MEMORY_HEADER_WITH_EDIT = `# Memory

The block below is the live contents of \`workspace/AGENTS.md\`, re-read on every turn. This IS your persistent memory — do NOT re-read this file with any tool; the content here is always current. Update it by calling \`editFile({ path: "AGENTS.md", oldText: "...", newText: "..." })\` when you learn something worth remembering.

---`
/** For an agent with neither: the same content, with no way to update it named. */
const MEMORY_HEADER_WITHOUT_WRITE = `# Memory

The block below is the live contents of \`workspace/AGENTS.md\`, re-read on every turn. Do NOT re-read this file with any tool; the content here is always current.

---`
const READ_ONLY_HEADER = `# Project guidance

The block below is the live contents of \`workspace/AGENTS.md\`, re-read on every turn. It is read-only project guidance maintained by this app's authors — do NOT re-read this file with any tool; the content here is always current. Do NOT modify \`AGENTS.md\`: follow it, and keep anything you learn out of it.

---`

/**
 * Auto-injects the contents of <appRoot>/workspace/AGENTS.md into the
 * agent's system prompt under a "# Memory" heading (or "# Project guidance"
 * when the app made it read-only). Always-on: the presence
 * of the file IS the opt-in. Re-reads the file on every model turn (through
 * the injected MarkerFs) so the agent sees its own updated memory
 * immediately after it calls writeFile. With no MarkerFs (edge runtimes)
 * the fragment renders empty — same as when the file does not exist.
 *
 * Uses context.appRoot (not process.cwd()) so in-process test harnesses that
 * pass an explicit app root activate this capability regardless of the test
 * runner's working directory. In production (b4 dev), appRoot === cwd.
 *
 * `context.agentsMd.writable === false` (the app's `agentsMd: { writable:
 * false }`) swaps the header for a read-only one that drops the writeFile
 * instruction. That is prompt guidance only: nothing here blocks a write.
 */
export function createAgentsMdMarker(): CapabilityMarker {
  return {
    name: "agents-md",
    detect: async (_routeDir, _context) => true,
    load: async (_routeDir, context) => {
      const agentsMdPath = workspaceAgentsMdPath(context.appRoot)
      const markerFs = context.markerFs
      const fragment = (header: string): PromptFragment => ({
        placement: "after_user_prompt",
        render: () => (markerFs ? renderMemoryFragment(agentsMdPath, markerFs, header) : ""),
      })
      if (context.agentsMd?.writable === false) {
        return { promptFragment: fragment(READ_ONLY_HEADER) }
      }
      return {
        promptFragment: {
          ...fragment(MEMORY_HEADER),
          namesTools: ["writeFile"],
          withoutTools: {
            ...fragment(MEMORY_HEADER_WITH_EDIT),
            namesTools: ["editFile"],
            withoutTools: fragment(MEMORY_HEADER_WITHOUT_WRITE),
          },
        },
      }
    },
  }
}

// `pureResolve` has no process.cwd() to fall back on, so it throws on a
// relative base. context.appRoot is documented absolute (see
// CapabilityMarkerContext.appRoot) — a caller that violates that now fails
// loudly here instead of silently producing a cwd-relative memory path.
function workspaceAgentsMdPath(appRoot: string): string {
  return pureResolve(appRoot, "workspace", "AGENTS.md")
}

function renderMemoryFragment(path: string, markerFs: MarkerFs, header: string): string {
  if (!markerFs.existsSync(path)) return ""

  const size = markerFs.statSizeSync(path)
  if (size === undefined) return ""

  if (size > MAX_MEMORY_BYTES) {
    return `${header}\n\n(workspace/AGENTS.md is ${size} bytes; exceeds 64 KiB limit — not loaded)`
  }

  const raw = markerFs.readFileSync(path)
  if (raw === undefined) return ""

  const trimmed = raw.trim()
  if (trimmed.length === 0) return ""

  return `${header}\n\n${trimmed}`
}
