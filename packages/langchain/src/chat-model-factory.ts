import { readRuntimeEnv } from "@b4run/core"
import type { BuiltInModelProviderId, BuiltInToolsConfig, ReasoningConfig } from "@b4run/sdk"
import { errorDocsUrl, validateModelId } from "@b4run/sdk"
import { defaultModelImporter } from "#default-model-importer"
import { resolveBuiltInTools } from "./built-in-tools-config.js"
import { googleProviderOptions } from "./google-provider.js"
import { resolveReasoningConfig } from "./reasoning-config.js"

type Importer = (specifier: string) => Promise<Record<string, unknown>>
type ChatModelConstructor = new (options: Record<string, unknown>) => unknown

interface ProviderSpec {
  readonly packageName: string
  readonly exportName: string
  /**
   * The environment variable this provider's package reads its credential from
   * when the constructor is given none.
   *
   * Named here so {@link createChatModel} can read it through `readRuntimeEnv`
   * and pass it explicitly. Every one of these packages resolves it with
   * LangChain's `getEnvironmentVariable`, which reaches for `process.env` — and
   * on a runtime without `process` (workerd without `nodejs_compat`, which the
   * `hono` build target deliberately omits) that yields nothing, so the model
   * fails with "Missing credentials" no matter what the deployment's bindings
   * say. `ollama` has no entry because it needs no credential.
   */
  readonly apiKeyEnv?: string
}

const providerSpecs: Record<BuiltInModelProviderId, ProviderSpec> = {
  openai: {
    packageName: "@langchain/openai",
    exportName: "ChatOpenAI",
    apiKeyEnv: "OPENAI_API_KEY",
  },
  anthropic: {
    packageName: "@langchain/anthropic",
    exportName: "ChatAnthropic",
    apiKeyEnv: "ANTHROPIC_API_KEY",
  },
  // Official LangChain JS docs and current npm availability support this stable package/class.
  google: {
    packageName: "@langchain/google",
    exportName: "ChatGoogle",
    apiKeyEnv: "GOOGLE_API_KEY",
  },
  mistral: {
    packageName: "@langchain/mistralai",
    exportName: "ChatMistralAI",
    apiKeyEnv: "MISTRAL_API_KEY",
  },
  groq: { packageName: "@langchain/groq", exportName: "ChatGroq", apiKeyEnv: "GROQ_API_KEY" },
  ollama: { packageName: "@langchain/ollama", exportName: "ChatOllama" },
  xai: { packageName: "@langchain/xai", exportName: "ChatXAI", apiKeyEnv: "XAI_API_KEY" },
  openrouter: {
    packageName: "@langchain/openrouter",
    exportName: "ChatOpenRouter",
    apiKeyEnv: "OPENROUTER_API_KEY",
  },
}

/** Provider → the package that ships its chat model class. */
export const providerPackages: Readonly<Record<BuiltInModelProviderId, string>> =
  Object.fromEntries(
    Object.entries(providerSpecs).map(([provider, spec]) => [provider, spec.packageName]),
  ) as Readonly<Record<BuiltInModelProviderId, string>>

/**
 * The importer used when a call site passes none. Seeded, not injected,
 * because every `createChatModel` call sits behind route execution and threading
 * an option down to it would touch every layer in between — the same reason
 * `seedB4Config` exists.
 *
 * Set by a build-emitted edge entry point, whose bundle cannot contain the
 * default below: `import(specifier)` on a variable is unresolvable to a bundler,
 * so an edge deploy must hand over a map of STATIC specifiers instead. Unset on
 * every node path, which keeps the dynamic import.
 */
let seededImporter: Importer | undefined

/** Install the process-wide fallback importer. Last call wins. */
export function seedModelImporter(importer: Importer): void {
  seededImporter = importer
}

const warnedModelIds = new Set<string>()

/** Advisory once-per-process warning; never blocks model construction. */
export function warnOnUnknownModelId(opts: {
  readonly model: string
  readonly provider: string
}): void {
  const key = `${opts.provider} ${opts.model}`
  if (warnedModelIds.has(key)) return
  const verdict = validateModelId(opts)
  if (verdict.ok) return
  warnedModelIds.add(key)
  const suggestions = verdict.suggestions.map((s) => `"${s}"`).join(", ")
  console.warn(
    `[b4:models] [B4_E4002] model "${opts.model}" is not a known ${verdict.provider} model id.` +
      (suggestions ? ` Did you mean ${suggestions}?` : "") +
      " Proceeding anyway.",
  )
}

/**
 * The install command for the package manager that launched this process.
 * npm, pnpm, yarn and bun all set `npm_config_user_agent` (read through
 * `readRuntimeEnv`, so this stays edge-safe); npm is the default
 * because that is what `npm create b4-app` scaffolds.
 */
export function installCommand(packageName: string, userAgent: string | undefined): string {
  const manager = userAgent?.split("/", 1)[0]
  if (manager === "pnpm") return `pnpm add ${packageName}`
  if (manager === "yarn") return `yarn add ${packageName}`
  if (manager === "bun") return `bun add ${packageName}`
  return `npm install ${packageName}`
}

export function missingProviderPackageMessage(
  provider: BuiltInModelProviderId,
  packageName: string,
  userAgent?: string,
): string {
  const url = errorDocsUrl("B4_E4001")
  const docs = url ? ` See ${url}` : ""
  const install = installCommand(packageName, userAgent ?? readRuntimeEnv("npm_config_user_agent"))
  return `Provider "${provider}" requires ${packageName}. Install it with: ${install} [B4_E4001]${docs}`
}

/**
 * A JSON Schema the model's final text message must conform to, applied as the
 * provider's native schema-constrained output mode. Sent by AG-UI clients that
 * render the assistant's reply, as `forwardedProps.responseSchema`, and
 * bound on the ROOT model only: subagents, summarization and the memory
 * extractor construct their own models and never see it.
 */
export interface JsonSchemaResponseFormat {
  readonly type: "json_schema"
  /** Provider-facing schema name (OpenAI requires one; `^[a-zA-Z0-9_-]{1,64}$`). */
  readonly name: string
  readonly schema: Readonly<Record<string, unknown>>
}

/**
 * Providers whose chat model accepts a JSON-schema output format ALONGSIDE
 * bound tools, so an agent loop can keep calling tools and still have its
 * final message constrained:
 *
 * - `openai`: `response_format: { type: "json_schema", ... }` is a call
 *   option `@langchain/openai` forwards on both the Chat Completions and
 *   Responses paths, and the API accepts it together with `tools` — a turn
 *   that calls tools returns tool calls, a turn that answers returns JSON.
 * - `anthropic`: `outputConfig.format = { type: "json_schema", ... }` is the
 *   call option `withStructuredOutput({ method: "jsonSchema" })` itself binds.
 *
 * Every other provider is REJECTED when a response format is requested rather
 * than silently run unconstrained: from the client's side an ignored schema
 * and an honored one look identical until a reply fails to parse. Gemini in
 * particular refuses `responseSchema` combined with function declarations,
 * and the OpenAI-compatible gateways (`xai`, `openrouter`, `groq`) honor
 * `response_format` only for some upstream models, which is exactly the
 * silent no-op this exists to prevent.
 */
export const JSON_SCHEMA_RESPONSE_FORMAT_PROVIDERS: readonly BuiltInModelProviderId[] = [
  "openai",
  "anthropic",
]

export function supportsJsonSchemaResponseFormat(provider: BuiltInModelProviderId): boolean {
  return JSON_SCHEMA_RESPONSE_FORMAT_PROVIDERS.includes(provider)
}

export function unsupportedResponseFormatMessage(provider: BuiltInModelProviderId): string {
  return (
    `Provider "${provider}" cannot constrain the model's final message to a JSON schema alongside tool calls, ` +
    `so a client-supplied response schema is rejected rather than ignored. ` +
    `Supported providers: ${JSON_SCHEMA_RESPONSE_FORMAT_PROVIDERS.join(", ")}.`
  )
}

/**
 * What a route's model can take, as a content part: the one judgment behind
 * both the run-time drop decision (`toLangChainContent`) and the capability
 * document, once sub-project 3's PR 2 adds the `multimodal` section. Read off LangChain's per-model `profile`
 * (`@langchain/core` `ModelProfile`), every flag defaulting to `false`; a
 * model with no profile — every `ollama` and `mistral` model, an unknown id
 * elsewhere — falls back to a conservative per-provider table. `file` is a
 * provider fact, not a profile one: whether its converter maps a `fileId`.
 * Provider overrides (converter limits the profile does not know about) apply
 * after the profile, on both the profile and the fallback path.
 */
export interface ModalitySupport {
  readonly image: { readonly data: boolean; readonly url: boolean }
  readonly pdf: { readonly data: boolean; readonly url: boolean }
  readonly audio: boolean
  readonly video: boolean
  readonly toolResult: { readonly image: boolean; readonly pdf: boolean }
  /** Which part types this provider's converter maps a provider file handle (`fileId`) for. */
  readonly file: { readonly image: boolean; readonly pdf: boolean }
}

/**
 * Images inline or by URL, and nothing else. This is what every provider's
 * converter handles only together with the conversion module's mapping:
 * the `ollama` and `mistral` converters accept just the legacy `image_url`
 * block, and `toLangChainContent` emits that for them.
 */
export const DEFAULT_MODALITY_SUPPORT: ModalitySupport = {
  image: { data: true, url: true },
  pdf: { data: false, url: false },
  audio: false,
  video: false,
  toolResult: { image: false, pdf: false },
  file: { image: false, pdf: false },
}

/** Per provider, which part types its LangChain converter maps a `fileId` for; absent → none. Verified against the converters: anthropic maps both; openai's Chat Completions path maps only `file` blocks (its image branch has no fileId case); Google ID-backed file data remains unadvertised by this conservative capability policy. */
const FILE_HANDLE_SUPPORT: Partial<Record<BuiltInModelProviderId, ModalitySupport["file"]>> = {
  openai: { image: false, pdf: true },
  anthropic: { image: true, pdf: true },
}

/** Provider converter limits the profile does not know about. Verified against the installed packages. */
const PROVIDER_OVERRIDES: Partial<
  Record<BuiltInModelProviderId, (support: ModalitySupport) => ModalitySupport>
> = {
  // Chat Completions (the path B4.run uses; `useResponsesApi` is never set): a `file` block
  // maps only from `data`/`fileId` (a URL vanishes), and a tool message is reduced to its
  // text, so media in a tool result never reaches the model.
  openai: (s) => ({
    ...s,
    pdf: { ...s.pdf, url: false },
    toolResult: { image: false, pdf: false },
  }),
}

const PROVIDER_MODALITY_FALLBACK: Partial<Record<BuiltInModelProviderId, ModalitySupport>> = {
  // `@langchain/ollama` base64-encodes `image_url` content and cannot pass a URL through.
  ollama: { ...DEFAULT_MODALITY_SUPPORT, image: { data: true, url: false } },
}

interface ProfileFlags {
  readonly imageInputs?: unknown
  readonly imageUrlInputs?: unknown
  readonly pdfInputs?: unknown
  readonly audioInputs?: unknown
  readonly videoInputs?: unknown
  readonly imageToolMessage?: unknown
  readonly pdfToolMessage?: unknown
}

function readProfile(model: unknown): ProfileFlags | undefined {
  let current: unknown = model
  for (let depth = 0; depth < 4 && typeof current === "object" && current !== null; depth++) {
    const profile = (current as { readonly profile?: unknown }).profile
    if (typeof profile === "object" && profile !== null && Object.keys(profile).length > 0) {
      return profile as ProfileFlags
    }
    current = (current as { readonly bound?: unknown }).bound
  }
  return undefined
}

export function resolveModalitySupport(
  model: unknown,
  provider: BuiltInModelProviderId,
): ModalitySupport {
  const file = FILE_HANDLE_SUPPORT[provider] ?? DEFAULT_MODALITY_SUPPORT.file
  const profile = readProfile(model)
  const base: ModalitySupport = profile
    ? {
        image: { data: profile.imageInputs === true, url: profile.imageUrlInputs === true },
        pdf: { data: profile.pdfInputs === true, url: profile.pdfInputs === true },
        audio: profile.audioInputs === true,
        video: profile.videoInputs === true,
        toolResult: {
          image: profile.imageToolMessage === true,
          pdf: profile.pdfToolMessage === true,
        },
        file,
      }
    : { ...(PROVIDER_MODALITY_FALLBACK[provider] ?? DEFAULT_MODALITY_SUPPORT), file }
  const override = PROVIDER_OVERRIDES[provider]
  return override ? override(base) : base
}

/**
 * A model's LangChain `profile` read off its class, without constructing it:
 * every provider package's `profile` getter is a static per-id table that
 * reads only `this.model` (verified against the installed openai, anthropic,
 * google, groq, xai and openrouter packages; `@langchain/core`'s base
 * getter returns `{}`), and most constructors throw without a credential,
 * which a capability document must not depend on. `undefined` when the
 * provider package is not installed (the route could not run either) — the
 * caller advertises nothing rather than guessing. A class without its own
 * getter (`ollama`, `mistral`) yields an empty profile, so the provider
 * fallback applies, exactly as at run time.
 */
export async function readModelProfile(options: {
  readonly provider: BuiltInModelProviderId
  readonly model: string
  readonly importer?: Importer
}): Promise<{ readonly model: string; readonly profile: unknown } | undefined> {
  const spec = providerSpecs[options.provider]
  const importer = options.importer ?? seededImporter ?? defaultModelImporter
  let moduleExports: Record<string, unknown>
  try {
    moduleExports = await importer(spec.packageName)
  } catch (error) {
    if (isMissingModuleError(error, spec.packageName)) return undefined
    throw error
  }
  const Constructor = moduleExports[spec.exportName]
  if (typeof Constructor !== "function") return undefined
  const getter = findProfileGetter(Constructor.prototype as object | null)
  const profile = getter ? getter.call({ model: options.model }) : {}
  return { model: options.model, profile }
}

function findProfileGetter(prototype: object | null): (() => unknown) | undefined {
  for (
    let current = prototype;
    current !== null && current !== Object.prototype;
    current = Object.getPrototypeOf(current) as object | null
  ) {
    const descriptor = Object.getOwnPropertyDescriptor(current, "profile")
    if (descriptor?.get) return descriptor.get as () => unknown
  }
  return undefined
}

interface WithConfig {
  readonly withConfig: (config: Record<string, unknown>) => unknown
}

function hasWithConfig(model: unknown): model is WithConfig {
  return (
    typeof model === "object" &&
    model !== null &&
    "withConfig" in model &&
    typeof (model as { withConfig?: unknown }).withConfig === "function"
  )
}

/**
 * Bind the response format as a call option on the constructed model. A
 * `RunnableBinding` is what `createReactAgent` expects to find when it binds
 * tools — it merges the binding's config with `bindTools`' own — so the
 * format reaches every invocation of the model loop, and the tools do too.
 */
function bindResponseFormat(
  model: unknown,
  provider: BuiltInModelProviderId,
  format: JsonSchemaResponseFormat,
): unknown {
  if (!hasWithConfig(model)) {
    throw new Error(
      `Provider "${provider}" chat model does not expose withConfig(), so a response format cannot be bound.`,
    )
  }
  switch (provider) {
    case "openai":
      return model.withConfig({
        response_format: {
          type: "json_schema",
          json_schema: { name: format.name, schema: format.schema, strict: true },
        },
      })
    case "anthropic":
      return model.withConfig({
        outputConfig: { format: { type: "json_schema", schema: format.schema } },
      })
    default:
      throw new Error(unsupportedResponseFormatMessage(provider))
  }
}

const agentModels = new WeakMap<object, unknown>()

/** Remove only the standalone tool binding so createAgent can bind all tools together. */
export function modelForAgent(model: unknown): unknown {
  if (typeof model !== "object" || model === null) return model
  const configured = agentModels.get(model)
  agentModels.delete(model)
  return configured ?? model
}

function bindCallOptions(
  model: unknown,
  provider: string,
  options: Readonly<Record<string, unknown>>,
): unknown {
  if (!hasWithConfig(model))
    throw new Error(`Provider "${provider}" cannot bind builtInTools without withConfig().`)
  return model.withConfig({ ...options })
}

/** Construct a provider chat model with validated reasoning, built-ins, and response constraints. */
export async function createChatModel(options: {
  readonly model: string
  readonly provider: BuiltInModelProviderId
  /** Positive safe integer output budget for each provider call, when configured. */
  readonly maxOutputTokens?: number
  /** Provider-managed tools, bound on every invocation of the returned model. */
  readonly builtInTools?: BuiltInToolsConfig
  readonly reasoning?: ReasoningConfig
  readonly importer?: Importer
  /**
   * When set, the returned model is bound so its final message must match
   * the schema; see {@link JSON_SCHEMA_RESPONSE_FORMAT_PROVIDERS} for which
   * providers can. Any other provider rejects BEFORE its package is imported.
   */
  readonly responseFormat?: JsonSchemaResponseFormat
  /**
   * The chat model's `maxRetries`: how many times LangChain's `AsyncCaller`
   * re-sends one failed request. Agent routes pass `retry.maxAttempts - 1`;
   * left unset, the provider package's own default applies (6).
   */
  readonly maxRetries?: number
  /** Replaces LangChain's handler for each failed request; see `createModelRequestCounter`. */
  readonly onFailedAttempt?: (error: unknown) => unknown
}): Promise<unknown> {
  if (
    options.maxOutputTokens !== undefined &&
    (!Number.isSafeInteger(options.maxOutputTokens) || options.maxOutputTokens <= 0)
  ) {
    throw new Error("agent() maxOutputTokens must be a positive safe integer.")
  }
  if (options.responseFormat && !supportsJsonSchemaResponseFormat(options.provider)) {
    throw new Error(unsupportedResponseFormatMessage(options.provider))
  }
  // Checked against the resolved provider BEFORE the provider package loads: a
  // sub-object for another provider throws here rather than being ignored.
  const reasoning = resolveReasoningConfig(options.provider, options.reasoning)
  const builtIns = resolveBuiltInTools(options.provider, options.builtInTools)
  warnOnUnknownModelId({ model: options.model, provider: options.provider })
  const spec = providerSpecs[options.provider]
  const importer = options.importer ?? seededImporter ?? defaultModelImporter

  let moduleExports: Record<string, unknown>
  try {
    moduleExports = await importer(spec.packageName)
  } catch (error) {
    if (isMissingModuleError(error, spec.packageName)) {
      throw new Error(missingProviderPackageMessage(options.provider, spec.packageName))
    }
    throw error
  }

  const Constructor = moduleExports[spec.exportName]
  if (typeof Constructor !== "function") {
    throw new Error(
      `Provider "${options.provider}" package ${spec.packageName} does not export ${spec.exportName}.`,
    )
  }

  const constructorOptions: Record<string, unknown> = { model: options.model, outputVersion: "v0" }
  if (options.maxOutputTokens !== undefined) {
    const key =
      options.provider === "google"
        ? "maxOutputTokens"
        : options.provider === "ollama"
          ? "numPredict"
          : "maxTokens"
    constructorOptions[key] = options.maxOutputTokens
  }
  if (options.maxRetries !== undefined) constructorOptions.maxRetries = options.maxRetries
  if (options.onFailedAttempt) constructorOptions.onFailedAttempt = options.onFailedAttempt
  // ChatOpenAI's constructor reads `reasoning` (`reasoningEffort` is only a
  // per-call option) and streams a summary only on the Responses API;
  // ChatAnthropic reads `thinking`. `resolveReasoningConfig` spells both.
  Object.assign(constructorOptions, reasoning.constructorOptions, builtIns.constructorOptions)
  if (options.provider === "google")
    Object.assign(constructorOptions, googleProviderOptions(moduleExports))

  // The credential, resolved the same way the base URL below is.
  //
  // On Node this is a NO-OP by construction: `readRuntimeEnv` prefers
  // `process.env`, so the value passed here is byte-for-byte the one the
  // provider package would have read for itself, and when the variable is unset
  // nothing is passed and the package raises its own "Missing credentials"
  // exactly as before. What it changes is the runtime with no `process` at all,
  // where the package's own lookup silently finds nothing and no binding —
  // however correctly the operator set it — could ever reach the model.
  if (spec.apiKeyEnv) {
    const apiKey = readRuntimeEnv(spec.apiKeyEnv)
    if (apiKey) constructorOptions.apiKey = apiKey
  }

  if (options.provider === "openai") {
    // GPT-6 rejects function tools at its default effort in Chat Completions.
    // Replay the conversation from our journal without provider-side storage.
    if (/^gpt-6(?:\.|-)/.test(options.model)) {
      constructorOptions.useResponsesApi = true
      constructorOptions.zdrEnabled = true
    }
    // NOT a `typeof process` guard: this knob is load-bearing, not debug-only.
    // Guarding it would turn a crash into an edge deploy whose base URL cannot
    // be set at all — including the workerd CI lane, which points the model at
    // a local aimock through exactly this variable. `readRuntimeEnv` still
    // prefers `process.env`, so the Node path is unchanged.
    const baseURL = readRuntimeEnv("OPENAI_BASE_URL")
    if (baseURL) {
      constructorOptions.configuration = { baseURL }
    }
  }

  const model = new (Constructor as ChatModelConstructor)(constructorOptions)
  const configured =
    Object.keys(builtIns.callOptions).length > 0
      ? bindCallOptions(model, options.provider, builtIns.callOptions)
      : model
  const formatted = options.responseFormat
    ? bindResponseFormat(configured, options.provider, options.responseFormat)
    : configured
  if (builtIns.tools.length === 0) return formatted
  const bound = bindCallOptions(formatted, options.provider, { tools: builtIns.tools })
  // createAgent must bind the native definitions together with app tools itself.
  if (typeof bound === "object" && bound !== null) agentModels.set(bound, formatted)
  return bound
}

function isMissingModuleError(error: unknown, expectedPackageName: string): boolean {
  return (
    error instanceof Error &&
    ("code" in error ? (error as { code?: unknown }).code === "ERR_MODULE_NOT_FOUND" : true) &&
    referencesPackageSpecifier(error.message, expectedPackageName) &&
    /Cannot find (package|module)|ERR_MODULE_NOT_FOUND/i.test(error.message)
  )
}

function referencesPackageSpecifier(message: string, packageName: string): boolean {
  return (
    message.includes(`'${packageName}'`) ||
    message.includes(`"${packageName}"`) ||
    message.includes(`\`${packageName}\``)
  )
}
