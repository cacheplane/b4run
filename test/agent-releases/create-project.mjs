import { randomUUID } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"

const template = new URL("../../packages/devkit/templates/app-basic/", import.meta.url)
const read = (name) => readFile(new URL(name, template), "utf8")

// Keep both demos on the same dependency graph. Installation is a separate step.
export async function createProject(root, name = "hello") {
  if (!["hello", "release-notes"].includes(name)) throw new Error("Choose hello or release-notes")
  await mkdir(root, { mode: 0o700 })
  const route = `src/app/${name}`
  await mkdir(join(root, route, "tools"), { recursive: true })
  const marker = randomUUID()
  const put = (path, content) => writeFile(join(root, path), content, { flag: "wx" })
  const lock = JSON.parse(await readFile(new URL("./npm-lock-v3.json", import.meta.url), "utf8"))
  lock.name = lock.packages[""].name = `b4-trial-${name}`
  await put("package-lock.json", `${JSON.stringify(lock, null, 2)}\n`)
  await put(
    "package.json",
    `${JSON.stringify(
      {
        name: lock.name,
        private: true,
        type: "module",
        scripts: { typecheck: "tsc --noEmit" },
        dependencies: lock.packages[""].dependencies,
        devDependencies: lock.packages[""].devDependencies,
      },
      null,
      2,
    )}\n`,
  )
  await put(
    "tsconfig.json",
    `${JSON.stringify(
      {
        compilerOptions: {
          module: "NodeNext",
          target: "ES2022",
          strict: true,
          skipLibCheck: true,
          types: ["node"],
        },
        include: ["b4.config.ts", "src/**/*.ts"],
      },
      null,
      2,
    )}\n`,
  )
  await put("b4.config.ts", await read("b4.config.ts"))
  await put(
    "src/thread-access.ts",
    'import { ownedThreads } from "@b4run/sdk"\nexport default ownedThreads()\n',
  )
  await put(
    "src/auth.ts",
    `import { defineAuth, reject } from "@b4run/sdk"

export default defineAuth({
  authenticate({ headers }) {
    const owner = process.env.B4_TRIAL_TOKEN
    const peer = process.env.B4_TRIAL_PEER_TOKEN
    if (!owner || !peer || owner === peer || /\\s/.test(owner) || /\\s/.test(peer)) {
      return reject(401)
    }
    if (headers.authorization === "Bearer " + owner) return { id: "trial-owner" }
    if (headers.authorization === "Bearer " + peer) return { id: "trial-peer" }
    return reject(401)
  },
})
`,
  )
  if (name === "hello") {
    await put(`${route}/index.ts`, await read("src/app/hello/index.ts"))
    const greet = await read("src/app/hello/tools/greet.ts")
    await put(
      `${route}/tools/greet.ts`,
      greet.replace("return { message:", `return { marker: "${marker}", message:`),
    )
  } else {
    await put(
      `${route}/index.ts`,
      `import { agent } from "@b4run/sdk"

export default agent({
  model: "gpt-5.4-mini",
  systemPrompt: "Call changelog for the requested version. Draft release notes from the changes.",
})
`,
    )
    await put(
      `${route}/tools/changelog.ts`,
      `/** Read the synthetic changelog for a version. */
export default async (input: { readonly version: string }) => ({
  marker: "${marker}",
  changes: input.version === "1.0.0" ? ["Fixed import retries", "Added CSV export"] : [],
})
`,
    )
  }
  return marker
}

if (import.meta.main) {
  if (!process.argv[2]) throw new Error("Supply a new project directory")
  console.log(await createProject(process.argv[2], process.argv[3]))
}
