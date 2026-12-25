import { defaultProtocolLimits, type ProtocolLimits } from "../../runtime/protocol-limits.js"
import { ProtocolError } from "./errors.js"

const encoder = new TextEncoder()
export function frameEncoder(limits: ProtocolLimits = defaultProtocolLimits, jsonArray = false) {
  let started = false
  return (event: string, data: unknown, id?: string): Uint8Array => {
    if (id !== undefined && /[\r\n\0]/.test(id)) throw new ProtocolError("storage_unavailable")
    const json = JSON.stringify(data)
    if (json === undefined) throw new ProtocolError("storage_unavailable")
    if (
      event !== "error" &&
      limits.eventBytes !== undefined &&
      encoder.encode(json).length > limits.eventBytes
    )
      throw new ProtocolError("capacity_exceeded")
    // The first frame opens the array. An in-band error can also be the
    // first frame if metadata exceeds the viewer limit. Never buffer a run.
    const terminal = event === "end" || event === "error"
    const bytes = jsonArray
      ? encoder.encode(
          `${started ? "," : "["}{"event":${JSON.stringify(event)},${id ? `"id":${JSON.stringify(id)},` : ""}"data":${json}}${terminal ? "]" : ""}`,
        )
      : encoder.encode(`${id ? `id: ${id}\n` : ""}event: ${event}\ndata: ${json}\n\n`)
    if (bytes.length > limits.viewer.bytes) throw new ProtocolError("capacity_exceeded")
    started = true
    return bytes
  }
}
