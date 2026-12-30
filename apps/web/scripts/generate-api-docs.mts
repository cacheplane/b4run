import { generate } from "./api-reference/generate.mjs"

await generate(process.argv.includes("--check"))
