import { expect, it } from "vitest"
import * as image from "./opengraph-image"

it("renders the framework's 1200 by 630 card from local assets", async () => {
  expect("runtime" in image).toBe(false)
  expect(image.alt).toBe("B4.run framework: Ridiculous speed. Readable code.")
  const response = image.default()
  const bytes = new Uint8Array(await response.arrayBuffer())
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

  expect(response.headers.get("content-type")).toMatch(/^image\/png(?:;|$)/)
  expect(view.getUint32(16)).toBe(image.size.width)
  expect(view.getUint32(20)).toBe(image.size.height)
})
