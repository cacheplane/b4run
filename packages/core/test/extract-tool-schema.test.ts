import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, test } from "vitest"

import { extractToolSchemasForRoute } from "../src/typegen/extract-tool-schema.js"

let tempDir: string

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "b4-extract-schema-"))
})

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true })
})

function writeToolFile(dir: string, name: string, content: string): void {
  const toolsDir = join(dir, "tools")
  mkdirSync(toolsDir, { recursive: true })
  writeFileSync(join(toolsDir, `${name}.ts`), content)
}

async function extractSchemasFromSource(source: string) {
  const routeDir = join(tempDir, `route-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  writeToolFile(routeDir, "tool", source)
  return extractToolSchemasForRoute({ routeDir, sharedToolsDir: undefined })
}

// These suites drive the TypeScript compiler through
// `src/compiler/typescript-backend.ts`, so their runtime tracks machine load
// rather than the work in the test. Idle they finish well inside a second; under
// a saturated parallel run they have exceeded vitest's 5000ms default and failed
// as timeouts rather than as anything real. The explicit suite timeout leaves
// room for that without hiding a genuine hang.
describe("extractToolSchemasForRoute", { timeout: 30_000 }, () => {
  test.each([
    ["string", { type: "string" }],
    ["number", { type: "number" }],
    ["boolean", { type: "boolean" }],
    ['"known"', { type: "string", enum: ["known"] }],
    ["string[]", { type: "array", items: { type: "string" } }],
    [
      "{ value: string }",
      {
        type: "object",
        properties: { value: { type: "string" } },
        required: ["value"],
        additionalProperties: false,
      },
    ],
  ])("preserves null alongside %s in generated tool schemas", async (type, schema) => {
    const result = await extractSchemasFromSource(`
export default async function tool(input: {
  value: ${type} | null
  optional?: ${type} | null
}) { return input }
`)

    const parameters = result[0]?.parameters
    expect(parameters?.required).toEqual(["value"])
    for (const property of ["value", "optional"]) {
      const alternatives = parameters?.properties[property]?.anyOf
      const expected = [schema, { type: "null" }]
      expect(alternatives).toEqual(expect.arrayContaining(expected))
      for (const alternative of alternatives ?? []) {
        expect(expected).toContainEqual(alternative)
      }
    }
  })

  test("preserves nested nullable profile fields and standalone null", async () => {
    const result = await extractSchemasFromSource(`
export default async function submitCandidate(input: {
  profile: {
    /** Company name when known. */
    name: string | null
    description: string | null
    industry: string | null
  }
  missing: null
}) { return input }
`)

    const profile = result[0]?.parameters.properties.profile
    expect(profile?.required).toEqual(["name", "description", "industry"])
    expect(profile?.properties?.name?.description).toBe("Company name when known.")
    for (const field of ["name", "description", "industry"]) {
      expect(profile?.properties?.[field]?.anyOf).toEqual(
        expect.arrayContaining([{ type: "string" }, { type: "null" }]),
      )
    }
    expect(result[0]?.parameters.properties.missing).toEqual({ type: "null" })
  })

  describe("field comments", () => {
    type Schema = {
      description?: string
      properties?: Record<string, Schema>
      items?: Schema
    }

    /** Every described field, by dotted path. */
    async function fieldDescriptions(source: string): Promise<Record<string, string>> {
      const result = await extractSchemasFromSource(source)
      const found: Record<string, string> = {}
      const visit = (schema: Schema, path: string): void => {
        if (schema.description !== undefined && path) found[path] = schema.description
        for (const [name, field] of Object.entries(schema.properties ?? {})) {
          visit(field, path ? `${path}.${name}` : name)
        }
        if (schema.items) visit(schema.items, `${path}[]`)
      }
      visit(result[0]?.parameters as Schema, "")
      return found
    }

    const inline = (type: string) => `export default async (input: ${type}) => input`

    test.each<[string, string, Record<string, string>]>([
      [
        "on the line of the opening brace, with the field",
        `export default async function greet({ fullName }: { /** The person's full name */ fullName: string }) { return fullName }`,
        { fullName: "The person's full name" },
      ],
      [
        "on the line of the opening brace, above the field",
        inline("{ /** A */\n  a: string\n}"),
        { a: "A" },
      ],
      [
        "before each field of a one-line type",
        inline("{ /** A */ a: string; /** B */ readonly b?: number, /** C */ 'c': boolean }"),
        { a: "A", b: "B", c: "C" },
      ],
      [
        "before a second field on a later line",
        inline("{\n  a: string; /** B */ b: number\n}"),
        { b: "B" },
      ],
      [
        "in nested objects and arrays",
        inline("{ /** O */ o: { /** A */ a: string }; list: { /** B */ b: string }[] }"),
        { o: "O", "o.a": "A", "list[].b": "B" },
      ],
      [
        "in a one-line interface",
        `interface Input { /** A */ a: string; /** B */ b: number }\n${inline("Input")}`,
        { a: "A", b: "B" },
      ],
      [
        "in a one-line type alias",
        `type Input = { /** A */ a: string; /** B */ b: number }\n${inline("Input")}`,
        { a: "A", b: "B" },
      ],
      [
        "through a mapped type",
        `type Input = { /** A */ a: string; /** B */ b: number }\n${inline('Partial<Pick<Input, "b">>')}`,
        { b: "B" },
      ],
      [
        "in an intersection",
        inline("{ /** A */ a: string } & { /** B */ b: number }"),
        { a: "A", b: "B" },
      ],
      [
        "on both declarations of an intersected field",
        inline("{\n  /** Own line */\n  a: string\n} & { /** Same line */ a: string }"),
        { a: "Own line\nSame line" },
      ],
      [
        "overriding an inherited comment",
        `interface Base {\n  /** Base */\n  a: string\n}\ninterface Input extends Base { /** Own */ a: string }\n${inline("Input")}`,
        { a: "Own" },
      ],
      [
        "spanning lines, with tags left out",
        inline("{ /**\n * First,\n * second.\n * @example x\n */ a: string }"),
        { a: "First,\nsecond." },
      ],
      [
        "closest to the field when there are several",
        inline("{ /** Far */ /** Near */ a: string; /** Far */\n  /** Near */\n  b: string }"),
        { a: "Near", b: "Near" },
      ],
    ])("reads a comment %s", async (_case, source, expected) => {
      expect(await fieldDescriptions(source)).toEqual(expected)
    })

    test.each<[string, string, string]>([
      [
        "indented asterisk lines",
        "/** First\n                *   - nested bullet\n                *       code\n                */",
        "First\n - nested bullet\n     code",
      ],
      [
        "indented lines without asterisks",
        "/** First\n                  - nested bullet\n                      code\n                */",
        "First\n- nested bullet\n   code",
      ],
      [
        "a labelled link",
        "/** See {@link Foo | bar} and {@link Baz|qux}. */",
        "See {@link Foo bar} and {@link Baz qux}.",
      ],
      [
        "a labelled URL",
        "/** See {@link https://b4.run/docs | the docs}. */",
        "See {@link https://b4.run/docs the docs}.",
      ],
    ])("reads %s the same on the field's line as above it", async (_case, comment, expected) => {
      // Both comments start at column 15, so their continuation lines are equally indented.
      const sameLine = `type Input = {\n  x: string;${" ".repeat(3)}${comment} a: string }\n${inline("Input")}`
      const ownLine = `type Input = {\n  x: string\n${" ".repeat(15)}${comment}\n  a: string }\n${inline("Input")}`
      expect(await fieldDescriptions(ownLine)).toEqual({ a: expected })
      expect(await fieldDescriptions(sameLine)).toEqual({ a: expected })
    })

    test.each<[string, string]>([
      ["a line comment above the field", "{\n  // A\n  a: string\n}"],
      ["a line comment on the brace's line", "{ // A\n  a: string\n}"],
      ["a plain block comment above the field", "{\n  /* A */\n  a: string\n}"],
      ["a plain block comment on the field's line", "{ /* A */ a: string; /**/ b: string }"],
      [
        "a comment on the brace's line, apart from the first field",
        "{ /** All */\n\n  a: string }",
      ],
      [
        "a comment that ends the line of the field before",
        "{\n  a: string /** A */\n  b: string; /** B */\n  c: string\n}",
      ],
    ])("ignores %s", async (_case, type) => {
      expect(await fieldDescriptions(inline(type))).toEqual({})
    })
  })

  test("extracts full JSON Schema with JSDoc descriptions", async () => {
    const routeDir = join(tempDir, "route")
    writeToolFile(
      routeDir,
      "greet",
      `
/** Greets a user by name */
export default async function greet(input: {
  /** The user's name */
  name: string
  /** Optional greeting prefix */
  prefix?: string
}): Promise<{ message: string }> {
  return { message: (input.prefix ?? "Hello") + " " + input.name }
}
`,
    )

    const result = await extractToolSchemasForRoute({
      routeDir,
      sharedToolsDir: undefined,
    })

    expect(result).toEqual([
      {
        name: "greet",
        description: "Greets a user by name",
        parameters: {
          type: "object",
          properties: {
            name: { type: "string", description: "The user's name" },
            prefix: { type: "string", description: "Optional greeting prefix" },
          },
          required: ["name"],
          additionalProperties: false,
        },
      },
    ])
  })

  test("maps number, boolean, and array types correctly", async () => {
    const routeDir = join(tempDir, "route")
    writeToolFile(
      routeDir,
      "process",
      `
/** Processes data */
export default async function process(input: {
  count: number
  enabled: boolean
  tags: string[]
}): Promise<{ ok: boolean }> {
  return { ok: true }
}
`,
    )

    const result = await extractToolSchemasForRoute({
      routeDir,
      sharedToolsDir: undefined,
    })

    expect(result).toEqual([
      {
        name: "process",
        description: "Processes data",
        parameters: {
          type: "object",
          properties: {
            count: { type: "number" },
            enabled: { type: "boolean" },
            tags: { type: "array", items: { type: "string" } },
          },
          required: ["count", "enabled", "tags"],
          additionalProperties: false,
        },
      },
    ])
  })

  test("optional properties are omitted from required", async () => {
    const routeDir = join(tempDir, "route")
    writeToolFile(
      routeDir,
      "search",
      `
/** Searches items */
export default async function search(input: {
  query: string
  limit?: number
  offset?: number
}): Promise<{ results: string[] }> {
  return { results: [] }
}
`,
    )

    const result = await extractToolSchemasForRoute({
      routeDir,
      sharedToolsDir: undefined,
    })

    expect(result[0]?.parameters.required).toEqual(["query"])
  })

  test("string literal unions map to enum", async () => {
    const routeDir = join(tempDir, "route")
    writeToolFile(
      routeDir,
      "sort",
      `
/** Sorts items */
export default async function sort(input: {
  direction: "asc" | "desc"
}): Promise<{ ok: boolean }> {
  return { ok: true }
}
`,
    )

    const result = await extractToolSchemasForRoute({
      routeDir,
      sharedToolsDir: undefined,
    })

    expect(result[0]?.parameters.properties.direction).toEqual({
      type: "string",
      enum: ["asc", "desc"],
    })
  })

  test("no JSDoc gives empty description string and no description key on properties", async () => {
    const routeDir = join(tempDir, "route")
    writeToolFile(
      routeDir,
      "plain",
      `
export default async function plain(input: {
  value: string
}): Promise<{ ok: boolean }> {
  return { ok: true }
}
`,
    )

    const result = await extractToolSchemasForRoute({
      routeDir,
      sharedToolsDir: undefined,
    })

    expect(result[0]?.description).toBe("")
    expect(result[0]?.parameters.properties.value).toEqual({ type: "string" })
    expect("description" in (result[0]?.parameters.properties.value ?? {})).toBe(false)
  })

  test("keeps remarks tag continuation out of the tool description", async () => {
    const schemas = await extractSchemasFromSource(`
      /**
       * Searches indexed records.
       * @remarks
       * Uses the tenant-specific search index.
       */
      export default async function search(input: { query: string }) { return input }
    `)

    expect(schemas[0]?.description).toBe("Searches indexed records.")
  })

  test("no-parameter tools get empty properties and required", async () => {
    const routeDir = join(tempDir, "route")
    writeToolFile(
      routeDir,
      "ping",
      `
/** Health check */
export default async function ping(): Promise<{ pong: boolean }> {
  return { pong: true }
}
`,
    )

    const result = await extractToolSchemasForRoute({
      routeDir,
      sharedToolsDir: undefined,
    })

    expect(result).toEqual([
      {
        name: "ping",
        description: "Health check",
        parameters: {
          type: "object",
          properties: {},
          required: [],
          additionalProperties: false,
        },
      },
    ])
  })

  test("route-local tools shadow shared tools", async () => {
    const routeDir = join(tempDir, "route")
    const sharedDir = join(tempDir, "shared")

    writeToolFile(
      routeDir,
      "lookup",
      `
/** Local lookup */
export default async function lookup(input: { id: number }): Promise<{ found: boolean }> {
  return { found: true }
}
`,
    )
    writeToolFile(
      sharedDir,
      "lookup",
      `
/** Shared lookup */
export default async function lookup(input: { query: string }): Promise<{ found: boolean }> {
  return { found: true }
}
`,
    )

    const result = await extractToolSchemasForRoute({
      routeDir,
      sharedToolsDir: sharedDir,
    })

    expect(result).toHaveLength(1)
    expect(result[0]?.description).toBe("Local lookup")
    expect(result[0]?.parameters.properties.id).toEqual({ type: "number" })
  })

  test("merges shared and route-local tools", async () => {
    const routeDir = join(tempDir, "route")
    const sharedDir = join(tempDir, "shared")

    writeToolFile(
      routeDir,
      "local-tool",
      `
/** A local tool */
export default async function localTool(input: { x: string }): Promise<{ y: string }> {
  return { y: input.x }
}
`,
    )
    writeToolFile(
      sharedDir,
      "shared-tool",
      `
/** A shared tool */
export default async function sharedTool(input: { a: number }): Promise<{ b: number }> {
  return { b: input.a }
}
`,
    )

    const result = await extractToolSchemasForRoute({
      routeDir,
      sharedToolsDir: sharedDir,
    })

    expect(result).toHaveLength(2)
    expect(result[0]?.name).toBe("local-tool")
    expect(result[1]?.name).toBe("shared-tool")
  })

  test("extracts a nested object property", async () => {
    const schemas = await extractSchemasFromSource(`
      /** Search tool */
      export default async function search(input: {
        filter: { status: "open" | "closed"; limit: number }
      }) { return input }
    `)
    const filter = schemas[0]?.parameters.properties.filter
    expect(filter?.type).toBe("object")
    expect(filter?.properties?.status).toEqual({ type: "string", enum: ["open", "closed"] })
    expect(filter?.properties?.limit).toEqual({ type: "number" })
    expect(filter?.required).toEqual(["status", "limit"])
    expect(filter?.additionalProperties).toBe(false)
  })

  test("extracts an array of objects", async () => {
    const schemas = await extractSchemasFromSource(`
      export default async function f(input: { items: { id: number; label: string }[] }) { return input }
    `)
    const items = schemas[0]?.parameters.properties.items
    expect(items?.type).toBe("array")
    expect(items?.items?.type).toBe("object")
    expect(items?.items?.properties?.id).toEqual({ type: "number" })
  })

  test("falls back to string past the depth cap", async () => {
    const deep = Array.from({ length: 10 }).reduce((inner) => `{ n: ${inner} }`, "string")
    const schemas = await extractSchemasFromSource(`
      export default async function f(input: { root: ${deep} }) { return input }
    `)
    expect(JSON.stringify(schemas[0]?.parameters.properties.root)).toContain('"type":"string"')
  })

  describe("Record<string,T> support", () => {
    test("extracts a Record<string,T> map as additionalProperties", async () => {
      const schemas = await extractSchemasFromSource(`
        export default async function f(input: { meta: Record<string, number> }) { return input }
      `)
      const meta = schemas[0]?.parameters.properties.meta
      expect(meta?.type).toBe("object")
      expect(meta?.additionalProperties).toEqual({ type: "number" })
    })

    test("extracts a Record of objects", async () => {
      const schemas = await extractSchemasFromSource(`
        export default async function f(input: { byId: Record<string, { name: string }> }) { return input }
      `)
      const byId = schemas[0]?.parameters.properties.byId
      expect(byId?.additionalProperties).toMatchObject({ type: "object" })
    })
  })

  test("extracts an object union as anyOf", async () => {
    const schemas = await extractSchemasFromSource(`
      export default async function f(input: {
        action: { kind: "create"; name: string } | { kind: "delete"; id: number }
      }) { return input }
    `)
    const action = schemas[0]?.parameters.properties.action
    expect(action?.anyOf).toHaveLength(2)
    expect(action?.anyOf?.[0]?.type).toBe("object")
    expect(action?.anyOf?.[1]?.properties?.id).toEqual({ type: "number" })
  })

  describe("standalone literal types (discriminated-union discriminants)", () => {
    test("discriminated union: each member's discriminant field is a single string literal", async () => {
      const schemas = await extractSchemasFromSource(`
        export default async function f(input: {
          sort: { by: "date"; dir: "asc" | "desc" } | { by: "name" }
        }) { return input }
      `)
      const sort = schemas[0]?.parameters.properties.sort
      expect(sort?.anyOf).toHaveLength(2)
      // First member: by: "date"
      expect(sort?.anyOf?.[0]?.properties?.by).toEqual({ type: "string", enum: ["date"] })
      // First member: dir: "asc" | "desc"
      expect(sort?.anyOf?.[0]?.properties?.dir).toEqual({ type: "string", enum: ["asc", "desc"] })
      // Second member: by: "name"
      expect(sort?.anyOf?.[1]?.properties?.by).toEqual({ type: "string", enum: ["name"] })
    })

    test("top-level single string literal field", async () => {
      const schemas = await extractSchemasFromSource(`
        export default async function f(input: { mode: "fast" }) { return input }
      `)
      expect(schemas[0]?.parameters.properties.mode).toEqual({ type: "string", enum: ["fast"] })
    })

    test("no String.prototype members (charAt etc.) leak into schema", async () => {
      const schemas = await extractSchemasFromSource(`
        export default async function f(input: {
          sort: { by: "date"; dir: "asc" | "desc" } | { by: "name" }
        }) { return input }
      `)
      expect(JSON.stringify(schemas[0])).not.toContain("charAt")
    })
  })
})
