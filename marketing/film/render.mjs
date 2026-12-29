// Run from marketing/film. See README.md.
//   node render.mjs                 the home film: both cuts and their posters, to the website
//   node render.mjs --film hero     another film, from films/hero/film.json
//   node render.mjs wide            one cut
//   node render.mjs --proof [wide]  a sheet of stills in out/
//   node render.mjs --proof wide --at 5.2,5.3   stills at those seconds, full size
import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { bundle } from "@remotion/bundler"
import { getCompositions, renderFrames } from "@remotion/renderer"

const HOME = "save-to-running"
const args = process.argv.slice(2)
const proof = args.includes("--proof")
const at = args.includes("--at") ? args[args.indexOf("--at") + 1].split(",").map(Number) : null
const ids = args.filter((arg) => /^(wide|tall)$/.test(arg))
const name = args.includes("--film") ? args[args.indexOf("--film") + 1] : HOME
const manifest = resolve(name === HOME ? "film.json" : `films/${name}/film.json`)
if (!/^[a-z][a-z-]*$/.test(name ?? "") || !existsSync(manifest)) {
  console.error(`No film "${name}". Its manifest would be ${manifest}.`)
  process.exit(1)
}
const film = JSON.parse(readFileSync(manifest, "utf8"))
if (film.name !== name) throw Error(`${manifest} is named "${film.name}"`)
const { poster, narration, limit, crf = { wide: 28, tall: 27 } } = film
const target = proof ? resolve("out") : resolve(dirname(manifest), film.publish)
// Without one, Remotion downloads its own Chrome Headless Shell.
const browserExecutable = process.env.FILM_BROWSER
if (!browserExecutable) {
  console.error("Set FILM_BROWSER to a chrome-headless-shell binary. See README.md.")
  process.exit(1)
}

mkdirSync(target, { recursive: true })
const serveUrl = await bundle({
  entryPoint: resolve("src/index.tsx"),
  publicDir: resolve("assets"),
  // timing.ts takes its beats from the words.
  webpackOverride: (config) => ({
    ...config,
    module: {
      ...config.module,
      rules: [...(config.module?.rules ?? []), { test: /\.vtt$/, type: "asset/source" }],
    },
  }),
})
const ffmpeg = (...options) =>
  execFileSync("ffmpeg", ["-v", "error", "-y", ...options], { stdio: "inherit" })

// The page and its caption track read the narration from beside the film.
if (!proof && narration) {
  copyFileSync(resolve(dirname(manifest), narration), join(target, `${name}.en.vtt`))
  // So do its chapters, from a copy of the manifest.
  copyFileSync(manifest, join(target, `${name}.json`))
}

for (const composition of await getCompositions(serveUrl, { browserExecutable })) {
  const { fps, durationInFrames, height } = composition
  const id = composition.id.slice(name.length + 1)
  if (composition.id !== `${name}-${id}` || !film.cuts.includes(id)) continue
  if (ids.length && !ids.includes(id)) continue
  const outputDir = mkdtempSync(join(tmpdir(), "b4-film-"))
  const output = join(target, `${name}-${id}`)
  const cells = 24
  const frames = at
    ? at.map((second) => Math.round(second * fps))
    : Array.from({ length: cells }, (_, i) => Math.floor((i * durationInFrames) / cells))
  try {
    await renderFrames({
      serveUrl,
      composition,
      outputDir,
      browserExecutable,
      inputProps: {},
      imageFormat: "png",
      concurrency: 6,
      ...(proof ? { frames, scale: at ? 1 : 0.5 } : {}),
      onStart() {},
      onFrameUpdate() {},
    })
    const input = ["-framerate", String(fps), "-pattern_type", "glob", "-i", join(outputDir, "*.png")]
    if (proof) {
      const columns = at ? Math.min(at.length, 3) : id === "wide" ? 4 : 8
      const rows = Math.ceil(frames.length / columns)
      const scale = at ? Math.round(height * 0.75) : id === "wide" ? 324 : 400
      ffmpeg(
        ...input,
        "-vf",
        `scale=-2:${scale}:flags=lanczos,tile=${columns}x${rows}:padding=6:color=0x8a8a8e`,
        "-frames:v",
        "1",
        `${output}${at ? "-at" : ""}.png`,
      )
      continue
    }
    const colour = ["-colorspace", "bt709", "-color_trc", "bt709", "-color_primaries", "bt709"]
    ffmpeg(
      ...input,
      "-vf",
      "scale=out_color_matrix=bt709:out_range=tv",
      "-an",
      ...["-c:v", "libx264", "-preset", "veryslow", "-tune", "animation", "-crf", String(crf[id])],
      ...["-pix_fmt", "yuv420p", ...colour, "-movflags", "+faststart"],
      `${output}.mp4`,
    )
    const stills = readdirSync(outputDir).sort()
    ffmpeg(
      "-i",
      join(outputDir, stills[poster]),
      "-vf",
      "split[a][b];[a]palettegen=max_colors=256:reserve_transparent=0[p];[b][p]paletteuse=dither=none",
      `${output}.png`,
    )
    for (const file of [`${output}.mp4`, `${output}.png`])
      console.log(file, `${(statSync(file).size / 1000).toFixed(0)} KB`)
    if (limit && statSync(`${output}.mp4`).size > limit * 1000)
      throw Error(`${output}.mp4 is over the film's limit of ${limit} KB`)
  } finally {
    rmSync(outputDir, { recursive: true, force: true })
  }
}
