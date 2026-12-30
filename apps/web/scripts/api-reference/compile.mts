import { mkdirSync, symlinkSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import ts from "typescript6"
import { root } from "./registry.mjs"

export function compile(paths: Record<string, string>, stage: string) {
  const base = resolve(root, "packages/config-typescript")
  const config = ts.readConfigFile(resolve(base, "node.json"), ts.sys.readFile)
  const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, base)
  const sources = Object.fromEntries(
    Object.entries(paths).map(([name, path]) => [name, [resolve(root, path)]]),
  )
  const program = ts.createProgram(Object.values(sources).flat(), {
    ...options,
    rootDir: root,
    outDir: stage,
    paths: sources,
    emitDeclarationOnly: true,
    composite: false,
    jsx: ts.JsxEmit.ReactJSX,
    lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
    experimentalDecorators: true,
    useDefineForClassFields: false,
    declarationMap: false,
    typeRoots: [resolve(root, "apps/web/node_modules/@types")],
  })
  function check(diagnostics: readonly ts.Diagnostic[]) {
    if (diagnostics.length)
      throw new Error(
        ts.formatDiagnostics(diagnostics, {
          getCurrentDirectory: () => root,
          getCanonicalFileName: (s) => s,
          getNewLine: () => "\n",
        }),
      )
  }
  for (const file of program.getSourceFiles()) {
    if (
      file.fileName.startsWith(`${resolve(root, "packages")}/`) &&
      file.fileName.includes("/dist/") &&
      !file.fileName.includes("/node_modules/")
    ) {
      throw new Error(`API extraction must resolve workspace sources: ${file.fileName}`)
    }
  }
  check(ts.getPreEmitDiagnostics(program))
  check(program.emit().diagnostics)
  const declarations = Object.fromEntries(
    Object.entries(paths).map(([name, path]) => [
      name,
      [resolve(stage, path.replace(/\.tsx?$/, ".d.ts"))],
    ]),
  )
  for (const pkg of new Set(
    Object.values(paths).map((path) => path.split("/").slice(0, 2).join("/")),
  )) {
    const folder = resolve(stage, pkg)
    mkdirSync(folder, { recursive: true })
    symlinkSync(resolve(root, pkg, "node_modules"), resolve(folder, "node_modules"), "dir")
    writeFileSync(
      resolve(folder, "package.json"),
      JSON.stringify({ name: `@b4run/${pkg.slice(9)}`, type: "module" }),
    )
  }
  return { program, declarations }
}
