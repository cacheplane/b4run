import { startRuntimeServer } from "../../dist/lib/dev/runtime-server.js"

// Serves one app from the built runtime, so a test can kill the whole process.
const appRoot = process.argv[2]
if (!appRoot) throw new Error("Missing app root")
const server = await startRuntimeServer({ appRoot, port: 0, host: "127.0.0.1" })
process.send?.(server.url)
