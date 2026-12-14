/** Keep the installation root secret within the storage adapter. Domain and
 * installation separation allow new uses of this key without cursor reuse. */
export async function deriveHistorySigningKey(
  installationId: string,
  keyHex: unknown,
): Promise<CryptoKey> {
  if (typeof keyHex !== "string" || !/^[0-9a-f]{64}$/.test(keyHex))
    throw new Error("Invalid recovery installation key")
  const bytes = Uint8Array.from(keyHex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))
  const secret = await crypto.subtle.importKey("raw", bytes, "HKDF", false, ["deriveKey"])
  const encoder = new TextEncoder()
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: encoder.encode(installationId),
      info: encoder.encode("b4.agent-protocol.runtime.history.b4h1"),
    },
    secret,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign", "verify"],
  )
}
