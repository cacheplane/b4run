/**
 * A tool field's comment must reach the model. Each case binds one converted
 * tool to the provider's real chat model and reads the HTTP body it sends.
 */
import type { BuiltInModelProviderId } from "@b4run/sdk"
import { SUPPORTED_AGENT_PROVIDERS } from "@b4run/sdk"
import type { BaseChatModel } from "@langchain/core/language_models/chat_models"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createChatModel } from "../src/chat-model-factory.ts"
import { convertToolToLangChain } from "../src/tool-converter.ts"

// The shape typegen writes to `tools.json`: it records a description on each
// object property, wherever that object sits.
const parameters = {
  type: "object",
  properties: {
    fullName: { type: "string", description: "plain field" },
    nickname: { type: "string", description: "optional field" },
    tone: { type: "string", enum: ["warm", "formal"], description: "enum field" },
    title: { anyOf: [{ type: "string" }, { type: "null" }], description: "nullable field" },
    address: {
      type: "object",
      description: "object field",
      properties: { city: { type: "string", description: "nested field" } },
      required: ["city"],
      additionalProperties: false,
    },
    guests: {
      type: "array",
      description: "array field",
      items: {
        type: "object",
        properties: { age: { type: "number", description: "array item field" } },
        required: ["age"],
        additionalProperties: false,
      },
    },
    action: {
      description: "union field",
      anyOf: [
        {
          type: "object",
          properties: { wave: { type: "boolean", description: "first member field" } },
          required: ["wave"],
          additionalProperties: false,
        },
        {
          type: "object",
          properties: { bow: { type: "boolean", description: "second member field" } },
          required: ["bow"],
          additionalProperties: false,
        },
      ],
    },
  },
  required: ["fullName", "tone", "title", "address", "guests", "action"],
  additionalProperties: false,
}

const MODELS: Record<BuiltInModelProviderId, string> = {
  openai: "gpt-5.4-mini",
  anthropic: "claude-haiku-4-5",
  google: "gemini-2.5-flash",
  xai: "grok-4.3",
  groq: "openai/gpt-oss-20b",
  mistral: "mistral-small-latest",
  ollama: "llama3.1",
  openrouter: "openai/gpt-5.4-mini",
}

/** Every `description` in the body whose text is one of this tool's fields. */
function sentDescriptions(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(sentDescriptions)
  if (typeof value !== "object" || value === null) return []
  return Object.entries(value).flatMap(([key, entry]) =>
    key === "description" && typeof entry === "string" && entry.endsWith(" field")
      ? [entry]
      : sentDescriptions(entry),
  )
}

describe("tool field descriptions in the provider request", () => {
  const bodies: unknown[] = []

  beforeEach(() => {
    bodies.length = 0
    for (const name of ["OPENAI", "ANTHROPIC", "GOOGLE", "XAI", "GROQ", "MISTRAL", "OPENROUTER"])
      vi.stubEnv(`${name}_API_KEY`, "test-not-used")
    vi.stubEnv("OPENAI_BASE_URL", undefined)
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init)
      const text = await request.text()
      if (text) bodies.push(JSON.parse(text))
      return new Response('{"error":{"message":"offline"}}', {
        status: 400,
        headers: { "content-type": "application/json" },
      })
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it.each(SUPPORTED_AGENT_PROVIDERS)("%s", { timeout: 60_000 }, async (provider) => {
    const model = (await createChatModel({
      model: MODELS[provider],
      provider,
      maxRetries: 0,
    })) as BaseChatModel
    const tool = convertToolToLangChain({
      name: "greet",
      description: "Greet someone.",
      schema: parameters,
      run: () => "hi",
    })

    await expect(model.bindTools?.([tool]).invoke("Greet Ada")).rejects.toThrow()

    expect(bodies).toHaveLength(1)
    expect(sentDescriptions(bodies[0]).sort()).toEqual(
      [
        "plain field",
        "optional field",
        "enum field",
        "nullable field",
        "object field",
        "nested field",
        "array field",
        "array item field",
        "union field",
        "first member field",
        "second member field",
      ].sort(),
    )
  })

  // A client's tool schema arrives as plain JSON, so nothing typed its fields.
  it("leaves out a description that is not text", { timeout: 60_000 }, async () => {
    const model = (await createChatModel({
      model: MODELS.openai,
      provider: "openai",
      maxRetries: 0,
    })) as BaseChatModel
    const tool = convertToolToLangChain({
      name: "pick",
      schema: {
        type: "object",
        properties: {
          size: { type: "string", description: 123 },
          box: { type: "object", properties: { lid: { type: "string", description: {} } } },
          color: { type: "string", description: "" },
        },
      },
      run: () => "ok",
    })

    await expect(model.bindTools?.([tool]).invoke("Pick one")).rejects.toThrow()

    const [{ tools }] = bodies as [{ tools: { function: { parameters: unknown } }[] }]
    const sent = JSON.stringify(tools[0]?.function.parameters)
    expect(sent).toContain('"lid"')
    expect(sent).not.toContain("description")
  })
})
