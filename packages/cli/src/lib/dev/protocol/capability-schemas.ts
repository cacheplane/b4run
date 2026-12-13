import type { B4Agent } from "@b4run/sdk/agent-protocol"

/** Advertise only the input and recovery documents supported by this binding. */
export function controlSchemas(
  capabilities: B4Agent["capabilities"],
): B4Agent["metadata"]["b4"]["schemas"] {
  const controls = capabilities["run.b4.controls"]
  return {
    ...(controls?.injection
      ? {
          injectionInput: {
            type: "object",
            properties: {
              role: { enum: controls.systemInjection ? ["user", "system"] : ["user"] },
              content: { type: "string", minLength: 1 },
              name: { type: "string" },
              b4: { type: "object" },
            },
            required: ["role", "content"],
          },
        }
      : {}),
    ...(controls?.stateEdit
      ? {
          stateEdit: {
            type: "object",
            properties: {
              values: { type: "object" },
              messages: { type: "array", items: { type: "object" } },
            },
            anyOf: [{ required: ["values"] }, { required: ["messages"] }],
          },
        }
      : {}),
    ...(capabilities["run.b4.recovery"] ? { recovery: { type: "object" } } : {}),
  }
}
