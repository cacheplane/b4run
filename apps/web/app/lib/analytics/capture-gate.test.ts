import { describe, expect, it } from "vitest"
import { shouldCaptureSignals } from "./capture-gate"

describe("shouldCaptureSignals", () => {
  it.each([
    [{ key: "phc_x", host: "b4.run", captureLocal: false }, true],
    [{ key: "phc_x", host: "www.b4.run", captureLocal: false }, true],
    [{ key: "phc_x", host: "WWW.B4.RUN", captureLocal: false }, true],
    [{ key: "phc_x", host: "b4-run-git-x.vercel.app", captureLocal: false }, false],
    [{ key: "phc_x", host: "localhost:3000", captureLocal: false }, false],
    [{ key: "phc_x", host: undefined, captureLocal: false }, false],
    [{ key: "phc_x", host: "localhost:3000", captureLocal: true }, true],
    [{ key: "phc_x", host: "[::1]:3000", captureLocal: true }, true],
    [{ key: "phc_x", host: "127.0.0.1", captureLocal: true }, true],
    [{ key: "phc_x", host: "localhost.example.org", captureLocal: true }, false],
    [{ key: "phc_x", host: "preview.vercel.app", captureLocal: true }, false],
    [{ key: "phc_x", host: undefined, captureLocal: true }, false],
    [{ key: "phc_x", host: "b4.run:8888", captureLocal: true }, false],
    [{ key: undefined, host: "b4.run", captureLocal: true }, false],
    [{ key: "   ", host: "b4.run", captureLocal: false }, false],
  ])("shouldCaptureSignals(%o) -> %s", (input, expected) => {
    expect(shouldCaptureSignals(input)).toBe(expected)
  })
})
