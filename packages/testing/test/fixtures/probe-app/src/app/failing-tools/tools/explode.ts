/** Always throws an ordinary Error. */
export default async function explode(input: { reason: string }): Promise<string> {
  throw new Error(`exploded: ${input.reason}`)
}
