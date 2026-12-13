/**
 * Stable UUIDv8 address for an arbitrary native AG-UI thread id. The address
 * alone is never an identity proof. The native reader also compares the exact
 * original id and reauthorizes its caller before returning a snapshot.
 */
export async function nativeThreadUUID(original: string): Promise<string> {
  if (!original || original.length > 4096 || encodeURIComponent(original).length > 4096)
    throw new Error("Invalid native thread id")
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(original))
    return original
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(original))
  const bytes = new DataView(digest, 0, 16)
  bytes.setUint8(6, (bytes.getUint8(6) & 15) | 128)
  bytes.setUint8(8, (bytes.getUint8(8) & 63) | 128)
  const hex = Array.from(new Uint8Array(digest, 0, 16), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
