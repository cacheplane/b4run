import { rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { isolatedApp } from "./isolated-app.js"

/**
 * An installation that needs no Docker. Its workspace is a host directory and
 * its verifier always passes, so the real runtime, tools, records, and approval
 * gate run. It says nothing about whether a repair works.
 */
export async function hostApp(): Promise<string> {
  const appRoot = await isolatedApp()
  await writeFile(
    join(appRoot, "src/review/verifier.ts"),
    `export async function verifyChanges() {
  const suite = { passed: true }
  return { passed: true, visible: suite, independent: suite }
}
`,
  )
  await writeFile(
    join(appRoot, "b4.config.ts"),
    `import { config } from "@b4run/cli"
import { hostDirectoryProvider } from "./host-provider.js"
import { configuredProject } from "./src/project/catalog.js"
import { projectWorkspace } from "./src/project/workspace.js"

export default config({
  appDir: "src/app",
  sandbox: {
    provider: hostDirectoryProvider(${JSON.stringify(workspaces(appRoot))}),
    workspace: projectWorkspace(configuredProject.id),
    network: { mode: "deny" },
  },
  permissions: { allow: { bash: ["npm test"] } },
})
`,
  )
  await writeFile(join(appRoot, "host-provider.ts"), providerSource)
  return appRoot
}

// Beside the app: `b4 dev` restarts when a directory appears inside it.
const workspaces = (appRoot: string) => `${appRoot}-workspaces`

export async function removeHostApp(appRoot: string): Promise<void> {
  for (const path of [appRoot, workspaces(appRoot)])
    await rm(path, { recursive: true, force: true, maxRetries: 5 })
}

/** Where a candidate's live workspace is, so a test can edit it behind the agent. */
export const hostWorkspace = (appRoot: string, workspaceId: string) =>
  join(workspaces(appRoot), workspaceId)

const providerSource = `import { randomUUID } from "node:crypto"
import { lstat, mkdir, readdir, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import type { ManagedWorkspaceProvider, ReadyWorkspace, SandboxProvider } from "@b4run/workspace"

export function hostDirectoryProvider(root: string): SandboxProvider {
  const ready = new Map<string, ReadyWorkspace>()
  const edited = new Set<string>()
  const unused = async () => {
    throw new Error("Only managed workspaces are supported")
  }
  const workspaces: ManagedWorkspaceProvider = {
    name: "host-directory",
    async resolveEnvironment() {
      return {
        binding: { provider: "host-directory", scope: "test", account: "local" },
        identity: "host",
      }
    },
    async inspectCreation(intent) {
      const workspace = ready.get(intent.operationId)
      return workspace ? { status: "ready", workspace } : { status: "absent" }
    },
    async create(intent, source) {
      const directory = join(root, intent.operationId)
      for (const file of source.files) {
        await mkdir(dirname(join(directory, file.path)), { recursive: true })
        await writeFile(join(directory, file.path), Buffer.from(file.base64, "base64"))
      }
      for (const link of intent.environmentLinks)
        await symlink(link.target, join(directory, link.path))
      const workspace: ReadyWorkspace = {
        reference: {
          version: 1,
          installationId: intent.installationId,
          operationId: intent.operationId,
          threadId: intent.threadId,
          intentDigest: intent.digest,
          resource: { directory: intent.operationId },
        },
        provenance: {
          sourceDigest: source.digest,
          environment: intent.environment,
          ...(intent.baseline ? { baselineCommit: "0".repeat(40) } : {}),
          retention: { filesystem: "until-destroy", memory: "discarded" },
        },
      }
      ready.set(intent.operationId, workspace)
      return workspace
    },
    async reconnect({ reference }) {
      const host = (path: string) =>
        join(root, reference.operationId, path.replace(/^\\/workspace\\/?/, ""))
      return {
        reference: { workspace: reference, incarnation: randomUUID() },
        handle: {
          threadId: reference.threadId,
          workspaceRoot: "/workspace",
          filesystem: {
            readFile: (path) => readFile(host(path), "utf8"),
            readBinaryFile: async (path) => new Uint8Array(await readFile(host(path))),
            async writeFile(path, text) {
              await writeFile(host(path), text)
              edited.add(reference.operationId)
              return { bytesWritten: Buffer.byteLength(text) }
            },
            listDir: (path) => readdir(host(path)),
            realPath: async (path) => path,
            async lstat(path) {
              const entry = await lstat(host(path))
              const kind = entry.isSymbolicLink()
                ? "symlink"
                : entry.isDirectory()
                  ? "directory"
                  : "file"
              return {
                kind,
                size: kind === "file" ? entry.size : 0,
                executable: false,
                ...(kind === "symlink" ? { target: await readlink(host(path)) } : {}),
              }
            },
          },
          // Runs nothing: a stand-in test result that fails until the agent edits a file.
          exec: {
            runCommand: async () => ({ stdout: "", stderr: "", exitCode: edited.has(reference.operationId) ? 0 : 1 }),
          },
        },
      }
    },
    async release() {},
    async destroy({ intent }) {
      ready.delete(intent.operationId)
      await rm(join(root, intent.operationId), { recursive: true, force: true })
    },
  }
  return { name: "host-directory", workspaces, acquire: unused, release: unused, destroy: unused }
}
`
