import type * as Testing from "@b4run/testing"

/*
 * One scripted turn of the starter's /hello route, and what happened in it.
 * capture.mts drives it with the published packages, scenario.test.ts with this
 * workspace's, so the two can be compared.
 */

/** What the app sent the model: the body of one recorded request. */
interface ModelRequest {
  readonly model: string
  readonly messages: readonly {
    readonly role: string
    readonly content: string
    readonly tool_calls?: readonly {
      readonly function: { readonly name: string; readonly arguments: string }
    }[]
  }[]
  readonly tools: readonly { readonly function: { readonly name: string } }[]
}

export async function observe(
  { createAgentHarness, script }: Pick<typeof Testing, "createAgentHarness" | "script">,
  appRoot: string,
) {
  const harness = await createAgentHarness({ appRoot, route: "/hello#agent" })
  try {
    const input = "Greet Ada"
    const run = await harness.run({
      input,
      fixtures: script()
        .user("Greet Ada")
        .callsTool("greet", { name: "Ada" })
        .replies("I said hello to Ada."),
    })
    // The mock keeps every request it was sent, and what it answered.
    const journal = (await (await fetch(new URL("/__aimock/journal", harness.baseUrl))).json()) as {
      readonly body: ModelRequest
      readonly response: { readonly fixture: { readonly response: unknown } }
    }[]
    return {
      input,
      exchanges: journal.map(({ body, response }) => ({
        request: {
          model: body.model,
          messages: body.messages.map(({ role, content, tool_calls }) => ({
            role,
            content,
            ...(tool_calls
              ? {
                  toolCalls: tool_calls.map((call) => ({
                    name: call.function.name,
                    arguments: call.function.arguments,
                  })),
                }
              : {}),
          })),
          tools: body.tools.map((tool) => tool.function.name),
        },
        answer: response.fixture.response,
      })),
      toolCalls: run.toolCalls.map(({ name, args }) => ({ name, args })),
      toolResults: run.toolResults.map(({ name, content, isError }) => ({
        name,
        content,
        isError,
      })),
      finalMessage: run.finalMessage,
    }
  } finally {
    await harness.close()
  }
}

export type Observed = Awaited<ReturnType<typeof observe>>
