import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import {
  CompilerState,
  Extractor,
  ExtractorConfig,
  ExtractorLogLevel,
  type IConfigFile,
} from "@microsoft/api-extractor"
import type { Entry } from "../../lib/api/model"
import { root } from "./registry.mjs"

export interface Model {
  isProtected?: boolean
  isReadonly?: boolean
  releaseTag?: string
  name: string
  kind: string
  docComment?: string
  excerptTokens?: { text: string; canonicalReference?: string }[]
  members?: Model[]
  parameters?: {
    parameterName: string
    isOptional: boolean
    parameterTypeTokenRange: { startIndex: number; endIndex: number }
  }[]
  returnTypeTokenRange?: { startIndex: number; endIndex: number }
}

export function extract(stage: string, paths: Record<string, string[]>) {
  let compilerState: CompilerState | undefined
  return (entry: Entry) => {
    const file = resolve(stage, "model.api.json")
    const pkg = resolve(root, "packages", entry.packageName.slice(7), "package.json")
    const config = ExtractorConfig.prepare({
      configObjectFullPath: resolve(root, "apps/web/scripts/api-extractor.json"),
      packageJsonFullPath: pkg,
      packageJson: JSON.parse(readFileSync(pkg, "utf8")),
      configObject: {
        projectFolder: root,
        enumMemberOrder: "preserve" as NonNullable<IConfigFile["enumMemberOrder"]>,
        mainEntryPointFilePath: paths[entry.importPath]?.[0] ?? "",
        compiler: {
          overrideTsconfig: {
            compilerOptions: {
              target: "ES2022",
              module: "ESNext",
              moduleResolution: "Bundler",
              paths,
              strict: true,
              skipLibCheck: true,
              types: ["node", "react"],
              typeRoots: [resolve(root, "apps/web/node_modules/@types")],
            },
            files: Object.values(paths).flat(),
          },
        },
        apiReport: { enabled: false },
        dtsRollup: { enabled: false },
        tsdocMetadata: { enabled: false },
        docModel: { enabled: true, apiJsonFilePath: file, includeForgottenExports: false },
      },
    })
    compilerState ??= CompilerState.create(config)
    const errors: string[] = []
    const result = Extractor.invoke(config, {
      compilerState,
      localBuild: true,
      messageCallback(message) {
        if (message.logLevel === ExtractorLogLevel.Error)
          errors.push(`${message.sourceFilePath}:${message.sourceFileLine} ${message.text}`)
        message.handled = true
      },
    })
    if (!result.succeeded)
      throw new Error(`API Extractor failed for ${entry.importPath} ${errors.join("\n")}`)
    const model: Model = JSON.parse(readFileSync(file, "utf8"))
    return model.members?.find((m) => m.kind === "EntryPoint")?.members ?? []
  }
}
