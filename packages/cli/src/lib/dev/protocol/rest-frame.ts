import { defaultProtocolLimits, type ProtocolLimits } from "../../runtime/protocol-limits.js"
import { ProtocolError } from "./errors.js"

const encoder = new TextEncoder()
export function frameEncoder(limits: ProtocolLimits = defaultProtocolLimits) {
  return (event: string, data: unknown, id?: string): Uint8Array => {
    if (id !== undefined && /[\r\n\0]/.test(id)) throw new ProtocolError("storage_unavailable")
    const json = JSON.stringify(data)
    if (
      event !== "error" &&
      limits.eventBytes !== undefined &&
      encoder.encode(json).length > limits.eventBytes
    )
      throw new ProtocolError("capacity_exceeded")
    const bytes = encoder.encode(`${id ? `id: ${id}\n` : ""}event: ${event}\ndata: ${json}\n\n`)
    if (bytes.length > limits.viewer.bytes) throw new ProtocolError("capacity_exceeded")
    return bytes
  }
}
