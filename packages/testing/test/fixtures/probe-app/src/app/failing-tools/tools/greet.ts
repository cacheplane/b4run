export default async function greet(input: { name: string }): Promise<string> {
  return `Hello, ${input.name}`
}
