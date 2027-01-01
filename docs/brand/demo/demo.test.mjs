import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { EventEmitter } from "node:events"
import { readFileSync } from "node:fs"
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename as renameFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { createServer as createNetServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath, pathToFileURL } from "node:url"
import { register, tsImport } from "tsx/esm/api"

import {
  assertAwcStubServed,
  assertLoopbackAwcBaseUrl,
  assertMemoryCandidate,
  assertLoopbackModelBaseUrl,
  awaitApprovalCard,
  buildChildEnvironment,
  centerInScroller,
  captureDemo,
  assembleScreencastVideo,
  closeBrowserResources,
  createBrowserResources,
  createScreencastRecorder,
  createManagedChildRegistry,
  createManagedServiceMonitor,
  expectedRootToolSteps,
  fillActiveWorkbenchComposer,
  frameSurface,
  generatedInstallCommand,
  generatedTestCommand,
  HIDE_NEXT_DEV_INDICATOR,
  installCaptureSignalHandlers,
  openReadyWorkbench,
  parseCaptureArguments,
  raceCapturePhase,
  restoreWorkbenchThread,
  runManagedCommand,
  SCREENCAST_OPTIONS,
  SCREENCAST_SCALE,
  sanitizeOperationalEnvironment,
  screencastConcat,
  screencastMotion,
  settleWorkbenchViewport,
  startHttpService,
  startWithAssignedPort,
  validateRunId,
  validateToolchainVersions,
  waitForWorkbenchRunCompletion,
} from "./capture.mjs"
import {
  checkLocalMedia,
  checkRemoteMedia,
  MEDIA_CAPTIONS,
  MEDIA_CONTRACTS,
  parseMediaCheckArguments,
  probeFile,
  runBoundedRemoteOperation,
  validateDemoMediaCatalog,
  validateLocalMediaContract,
  validateMediaManifestLayout,
  validateStagedMediaManifest,
  VIDEO_BYTE_LIMIT,
} from "./check-media.mjs"
import {
  CODE_PANE_LINES,
  DIRECTOR_FONTS,
  renderDirector,
  snapWindowStart,
  twoPaneColumns,
  windowAround,
  wordmarkSvg,
} from "./director.mjs"
import {
  createTrimPlan,
  encodeCaptureArtifacts,
  encodePoster,
  encodeVideo,
  publishFixedAssets,
  runEncoderCommand,
  VIDEO_CODEC_ARGUMENTS,
} from "./encode.mjs"
import { getAvailableLoopbackPort, spawnManaged, stopManaged, waitForHttp } from "./processes.mjs"
import { startAwcStub } from "./awc-stub.mjs"
import {
  APP_ACTIONS,
  APP_FOCUS,
  beatSceneName,
  STORYBOARD,
  storyboardPaths,
} from "./storyboard.mjs"
import {
  DEMO_FILE_PROMPT,
  DEMO_FIXTURES,
  DEMO_PLAN_ANSWER,
  DEMO_PLAN_TOOLS,
  DEMO_PROMPT,
  DEMO_SCENARIO,
  assertScenarioCurrent,
  demoAwcData,
  demoScenario,
} from "./scenario.mjs"
import {
  buildDemoMediaCatalog,
  createUploadPlan,
  MEDIA_UPLOAD_PATHS,
  parseUploadArguments,
  uploadReadmeMedia,
  validatePublicBaseUrl,
  validateUploadPathname,
  writeDemoMediaCatalog,
} from "./upload.mjs"

function videoProbe({
  codecName,
  duration,
  width = 1440,
  height = 810,
  frameRate = "30/1",
  reportedFrameRate = frameRate,
}) {
  return {
    streams: [
      {
        codec_name: codecName,
        codec_type: "video",
        width,
        height,
        avg_frame_rate: frameRate,
        r_frame_rate: reportedFrameRate,
      },
    ],
    format: { duration: String(duration) },
  }
}

function validMediaFixtures() {
  const files = new Map()
  for (const contract of MEDIA_CONTRACTS) {
    files.set(contract.mp4, {
      size: 8_400_000,
      probe: videoProbe({
        codecName: "h264",
        duration: 58,
      }),
    })
    files.set(contract.webm, {
      size: 8_100_000,
      probe: videoProbe({
        codecName: "vp9",
        duration: 58,
      }),
    })
    files.set(contract.poster, {
      size: 80_000,
      probe: videoProbe({ codecName: "webp", duration: 0 }),
    })
  }
  files.set("docs/brand/demo/transcript.md", {
    size: 2_000,
    text: "Exact static walkthrough",
  })
  return files
}

async function validateMedia(overrides = new Map()) {
  const files = validMediaFixtures()
  for (const [path, value] of overrides) files.set(path, value)
  return validateLocalMediaContract({
    files,
    captions: {
      "product-loop":
        "The navlog agent's code, then the Workbench planning, approving and restoring a flight.",
    },
  })
}

test("media contracts accept the exact flagship formats", async () => {
  assert.deepEqual(await validateMedia(), [])
})

test("the flagship contract is one 45-75 s clip with 12,000,000-byte videos and no README animation", () => {
  assert.equal(MEDIA_CONTRACTS.length, 1)
  assert.deepEqual(
    { ...MEDIA_CONTRACTS[0] },
    {
      name: "product-loop",
      minimumDuration: 45,
      maximumDuration: 75,
      mp4: "docs/brand/demo/artifacts/output/product-loop.mp4",
      webm: "docs/brand/demo/artifacts/output/product-loop.webm",
      poster: "apps/web/public/demo/product-loop-poster.webp",
    },
  )
  assert.equal(VIDEO_BYTE_LIMIT, 12_000_000)
})

test("media contracts accept the duration window's edges and the byte budget exactly", async () => {
  for (const duration of [45, 75]) {
    assert.deepEqual(
      await validateMedia(
        new Map([
          [
            "docs/brand/demo/artifacts/output/product-loop.mp4",
            { size: 12_000_000, probe: videoProbe({ codecName: "h264", duration }) },
          ],
          [
            "docs/brand/demo/artifacts/output/product-loop.webm",
            { size: 12_000_000, probe: videoProbe({ codecName: "vp9", duration }) },
          ],
        ]),
      ),
      [],
      `${duration} s at 12,000,000 bytes`,
    )
  }
})

test("media contracts no longer hold the videos to the take-1 2 MB budget or 12-18 s window", async () => {
  assert.deepEqual(
    await validateMedia(
      new Map([
        [
          "docs/brand/demo/artifacts/output/product-loop.mp4",
          { size: 9_500_000, probe: videoProbe({ codecName: "h264", duration: 61.2 }) },
        ],
      ]),
    ),
    [],
  )
  const failures = await validateMedia(
    new Map([
      [
        "docs/brand/demo/artifacts/output/product-loop.mp4",
        { size: 1_200_000, probe: videoProbe({ codecName: "h264", duration: 15 }) },
      ],
    ]),
  )
  assert.deepEqual(failures, [
    "product-loop must be 45-75 seconds; docs/brand/demo/artifacts/output/product-loop.mp4 is 15",
  ])
})

test("media contracts reject wrong dimensions and aspect ratio", async () => {
  const failures = await validateMedia(
    new Map([
      [
        "docs/brand/demo/artifacts/output/product-loop.mp4",
        {
          size: 8_400_000,
          probe: videoProbe({
            codecName: "h264",
            duration: 58,
            width: 1280,
            height: 800,
          }),
        },
      ],
    ]),
  )
  assert.ok(failures.some((failure) => /1440x810/.test(failure)))
})

test("media contracts reject durations outside the flagship window", async () => {
  const failures = await validateMedia(
    new Map([
      [
        "docs/brand/demo/artifacts/output/product-loop.mp4",
        {
          size: 1_200_000,
          probe: videoProbe({ codecName: "h264", duration: 44.99 }),
        },
      ],
      [
        "docs/brand/demo/artifacts/output/product-loop.webm",
        {
          size: 1_100_000,
          probe: videoProbe({ codecName: "vp9", duration: 75.01 }),
        },
      ],
    ]),
  )
  assert.ok(failures.some((failure) => /product-loop\.mp4/.test(failure) && /45-75 seconds/.test(failure)))
  assert.ok(failures.some((failure) => /product-loop\.webm/.test(failure) && /45-75 seconds/.test(failure)))
})

test("media contracts reject files over their byte budgets", async () => {
  const failures = await validateMedia(
    new Map([
      [
        "docs/brand/demo/artifacts/output/product-loop.mp4",
        {
          size: 12_000_001,
          probe: videoProbe({ codecName: "h264", duration: 58 }),
        },
      ],
      [
        "docs/brand/demo/artifacts/output/product-loop.webm",
        {
          size: 12_000_001,
          probe: videoProbe({ codecName: "vp9", duration: 58 }),
        },
      ],
    ]),
  )
  assert.deepEqual(failures, [
    "docs/brand/demo/artifacts/output/product-loop.mp4 must be at most 12,000,000 bytes",
    "docs/brand/demo/artifacts/output/product-loop.webm must be at most 12,000,000 bytes",
  ])
})

test("media contracts require every poster and the transcript", async () => {
  const files = validMediaFixtures()
  files.delete("apps/web/public/demo/product-loop-poster.webp")
  files.delete("docs/brand/demo/transcript.md")
  const failures = await validateLocalMediaContract({
    files,
    captions: Object.fromEntries(
      MEDIA_CONTRACTS.map(({ name }) => [name, "Accurate static description"]),
    ),
  })
  assert.ok(failures.some((failure) => /product-loop.*poster/.test(failure)))
  assert.ok(failures.some((failure) => /transcript/.test(failure)))
})

test("media contracts require 1440x810 WebP posters", async () => {
  const files = validMediaFixtures()
  files.set("apps/web/public/demo/product-loop-poster.webp", {
    size: 80_000,
    probe: videoProbe({
      codecName: "png",
      duration: 0,
      width: 1280,
      height: 720,
    }),
  })
  const failures = await validateLocalMediaContract({
    files,
    captions: Object.fromEntries(
      MEDIA_CONTRACTS.map(({ name }) => [name, "Accurate static description"]),
    ),
  })
  assert.ok(failures.some((failure) => /product-loop-poster\.webp.*WebP/.test(failure)))
  assert.ok(failures.some((failure) => /product-loop-poster\.webp.*1440x810/.test(failure)))
})

test("media contracts reject captions that claim scaffolding is visible", async () => {
  const files = validMediaFixtures()
  const failures = await validateLocalMediaContract({
    files,
    captions: {
      "product-loop": "Scaffold a B4.run app, then run it.",
    },
  })
  assert.ok(failures.some((failure) => /caption.*scaffold/i.test(failure)))
})

test("media contracts require H.264 MP4, VP9 WebM, and 30 fps", async () => {
  const failures = await validateMedia(
    new Map([
      [
        "docs/brand/demo/artifacts/output/product-loop.mp4",
        {
          size: 8_400_000,
          probe: videoProbe({ codecName: "hevc", duration: 58 }),
        },
      ],
      [
        "docs/brand/demo/artifacts/output/product-loop.webm",
        {
          size: 8_100_000,
          probe: videoProbe({
            codecName: "vp8",
            duration: 58,
            frameRate: "25/1",
          }),
        },
      ],
    ]),
  )
  assert.ok(failures.some((failure) => /product-loop\.mp4.*H\.264/.test(failure)))
  assert.ok(failures.some((failure) => /product-loop\.webm.*VP9/.test(failure)))
  assert.ok(failures.some((failure) => /product-loop\.webm.*30 fps/.test(failure)))
})

function validManifestLayout(repoRoot = "/repo", runId = "run-a") {
  const runRoot = `${repoRoot}/docs/brand/demo/artifacts/runs/${runId}`
  const outputRoot = `${runRoot}/output`
  const publicationRoot = `${runRoot}/publication`
  return {
    pointer: {
      schemaVersion: 1,
      runId,
      manifestPath: `${runRoot}/media-manifest.json`,
    },
    manifest: {
      schemaVersion: 1,
      runId,
      outputRoot,
      clips: Object.fromEntries(
        MEDIA_CONTRACTS.map(({ name }) => [
          name,
          {
            mp4: `${outputRoot}/${name}.mp4`,
            webm: `${outputRoot}/${name}.webm`,
            poster: `${publicationRoot}/${name}-poster.webp`,
          },
        ]),
      ),
      assetHashes: {
        posters: Object.fromEntries(MEDIA_CONTRACTS.map(({ name }) => [name, "b".repeat(64)])),
      },
    },
  }
}

test("media manifest layout rejects stale identity and cross-run paths", () => {
  const repoRoot = "/repo"
  const { pointer, manifest } = validManifestLayout(repoRoot)
  assert.doesNotThrow(() => validateMediaManifestLayout({ repoRoot, pointer, manifest }))
  assert.throws(
    () =>
      validateMediaManifestLayout({
        repoRoot,
        pointer: {
          ...pointer,
          runId: "stale-run",
          manifestPath: "/repo/docs/brand/demo/artifacts/runs/stale-run/media-manifest.json",
        },
        manifest,
      }),
    /pointer and manifest run IDs differ/,
  )
  assert.throws(
    () =>
      validateMediaManifestLayout({
        repoRoot,
        pointer,
        manifest: {
          ...manifest,
          clips: {
            ...manifest.clips,
            "product-loop": {
              ...manifest.clips["product-loop"],
              mp4: "/tmp/other-run/product-loop.mp4",
            },
          },
        },
      }),
    /product-loop\.mp4.*expected run output root/,
  )
  assert.throws(
    () =>
      validateMediaManifestLayout({
        repoRoot,
        pointer: { ...pointer, schemaVersion: 2 },
        manifest,
      }),
    /unsupported latest-media schema/,
  )
  assert.throws(
    () =>
      validateMediaManifestLayout({
        repoRoot,
        pointer,
        manifest: {
          ...manifest,
          assetHashes: { posters: { "product-loop": "not a hash" } },
        },
      }),
    /product-loop poster hash is missing or invalid/,
  )
})

test("local checker adapters surface manifest, probe, and CLI failures", async () => {
  await assert.rejects(
    checkLocalMedia({
      repoRoot: "/repo",
      async readFile() {
        throw new Error("manifest read failed")
      },
    }),
    /manifest read failed/,
  )
  const unsafeReads = []
  await assert.rejects(
    checkLocalMedia({
      repoRoot: "/repo",
      async readFile(path) {
        unsafeReads.push(path)
        if (path.endsWith("latest-media.json")) {
          return JSON.stringify({
            schemaVersion: 1,
            runId: "run-a",
            manifestPath: "/tmp/untrusted-manifest.json",
          })
        }
        throw new Error("unsafe manifest read")
      },
    }),
    /manifest path.*expected run output root/,
  )
  assert.deepEqual(unsafeReads, ["/repo/docs/brand/demo/artifacts/latest-media.json"])
  const repoRoot = "/repo"
  const { pointer, manifest } = validManifestLayout(repoRoot)
  await assert.rejects(
    checkLocalMedia({
      repoRoot,
      async readFile(path) {
        if (path.endsWith("latest-media.json")) return JSON.stringify(pointer)
        if (path.endsWith("media-manifest.json")) return JSON.stringify(manifest)
        if (path.endsWith("transcript.md")) return "transcript"
        throw new Error(`unexpected read: ${path}`)
      },
      async stat(path) {
        return { size: path.endsWith(".mp4") ? 8_400_000 : 80_000 }
      },
      async access() {},
      async probe() {
        throw new Error("probe failed")
      },
      async hash() {
        return "b".repeat(64)
      },
      log() {},
    }),
    /probe failed/,
  )
  assert.deepEqual(parseMediaCheckArguments(["--", "--local"]), {
    local: true,
  })
  assert.throws(() => parseMediaCheckArguments(["--invalid"]), /Usage:.*--local.*--remote/)
})

test("local checker rejects a fixed asset that differs from its selected run", async () => {
  const repoRoot = "/repo"
  const { pointer, manifest } = validManifestLayout(repoRoot)
  const fixedProductPoster = join(repoRoot, MEDIA_CONTRACTS[0].poster)
  await assert.rejects(
    checkLocalMedia({
      repoRoot,
      async readFile(path) {
        if (path.endsWith("latest-media.json")) return JSON.stringify(pointer)
        if (path.endsWith("media-manifest.json")) return JSON.stringify(manifest)
        throw new Error(`unexpected read: ${path}`)
      },
      async hash(path) {
        if (path === fixedProductPoster) return "c".repeat(64)
        return "b".repeat(64)
      },
      log() {},
    }),
    /product-loop fixed poster does not correspond to run run-a/,
  )
})

test("staged validation aborts and joins ffprobe before caller cleanup", async () => {
  const repoRoot = "/repo"
  const { pointer, manifest } = validManifestLayout(repoRoot)
  const controller = new AbortController()
  const reason = new Error("cancel staged validation")
  const events = []
  let markStarted
  const started = new Promise((resolve) => {
    markStarted = resolve
  })
  const validation = validateStagedMediaManifest({
    repoRoot,
    manifest,
    manifestPath: pointer.manifestPath,
    signal: controller.signal,
    async hash() {
      return "b".repeat(64)
    },
    async stat(path) {
      return { size: path.endsWith(".mp4") ? 8_400_000 : 8_100_000 }
    },
    async access() {},
    async readFile() {
      return "transcript"
    },
    probe(path, options) {
      return probeFile(path, {
        ...options,
        exec: async (_command, _args, { signal }) => {
          events.push("ffprobe started")
          markStarted()
          return new Promise((_resolve, reject) => {
            signal.addEventListener(
              "abort",
              () => {
                events.push("ffprobe abort received")
                setImmediate(() => {
                  events.push("ffprobe child settled")
                  reject(new Error("native child abort"))
                })
              },
              { once: true },
            )
          })
        },
      })
    },
  })
  await started
  controller.abort(reason)
  await assert.rejects(validation, (error) => error === reason)
  events.push("encoding cleanup")
  assert.deepEqual(events, [
    "ffprobe started",
    "ffprobe abort received",
    "ffprobe child settled",
    "encoding cleanup",
  ])
})

/** One recorded scene per storyboard beat, back to back, 2 s in and 1 s each. */
const BEAT_SCENES = Object.fromEntries(
  STORYBOARD.map((beat, index) => [
    beatSceneName(index, beat),
    { startMs: 2_000 + index * 1_000, endMs: 3_000 + index * 1_000 },
  ]),
)
const NAVLOG_BEAT = STORYBOARD.findIndex((beat) => beat.id === "navlog")

test("beat scenes are named beat-NN-id in storyboard order", () => {
  assert.deepEqual(Object.keys(BEAT_SCENES), [
    "beat-00-title",
    "beat-01-agent",
    "beat-02-ask",
    "beat-03-forecast",
    "beat-04-weather",
    "beat-05-tools",
    "beat-06-navlog",
    "beat-07-gate",
    "beat-08-file",
    "beat-09-memory",
    "beat-10-reload",
    "beat-11-close",
  ])
})

test("trim plan spans the first beat to the last and poses the poster at the navlog beat's end", () => {
  const trim = createTrimPlan({
    videoTimeline: { unit: "milliseconds", videoOffsetMs: 0, scenes: BEAT_SCENES },
  })
  // Beats run 2 s to 14 s; the navlog beat (index 6) ends at 9 s, 7 s into the trim.
  assert.equal(NAVLOG_BEAT, 6)
  assert.deepEqual(trim, { start: 2, duration: 12, posterTime: 6.75 })
})

test("trim plan maps scene times to video time through the screencast offset", () => {
  // The first frame came 1.5 s before the timeline started: every scene plays
  // 1.5 s later in the video than on the scene clock.
  const trim = createTrimPlan({
    videoTimeline: { unit: "milliseconds", videoOffsetMs: 1_500, scenes: BEAT_SCENES },
  })
  assert.deepEqual(trim, { start: 3.5, duration: 12, posterTime: 6.75 })
  assert.throws(
    () => createTrimPlan({ videoTimeline: { unit: "milliseconds", scenes: BEAT_SCENES } }),
    /no video offset/,
  )
  // A recording whose first frame came after the first beat began cannot hold it.
  assert.throws(
    () =>
      createTrimPlan({
        videoTimeline: { unit: "milliseconds", videoOffsetMs: -2_001, scenes: BEAT_SCENES },
      }),
    /recording starts after the first beat/,
  )
})

test("trim plan keeps the poster inside a navlog beat shorter than its lead", () => {
  const scenes = {
    ...BEAT_SCENES,
    "beat-06-navlog": { startMs: 8_000, endMs: 8_100 },
  }
  assert.equal(
    createTrimPlan({ videoTimeline: { unit: "milliseconds", videoOffsetMs: 0, scenes } }).posterTime,
    6,
  )
})

test("trim plan rejects a missing, overlapping or out-of-order beat", () => {
  assert.throws(
    () =>
      createTrimPlan({
        videoTimeline: {
          unit: "milliseconds",
          videoOffsetMs: 0,
          scenes: { ...BEAT_SCENES, "beat-05-tools": undefined },
        },
      }),
    /invalid beat-05-tools beat/,
  )
  assert.throws(
    () =>
      createTrimPlan({
        videoTimeline: {
          unit: "milliseconds",
          videoOffsetMs: 0,
          scenes: { ...BEAT_SCENES, "beat-11-close": { startMs: 7_000, endMs: 9_000 } },
        },
      }),
    /beat-11-close beat starts before beat-10-reload ends/,
  )
  assert.throws(
    () =>
      createTrimPlan({
        videoTimeline: {
          unit: "milliseconds",
          videoOffsetMs: 0,
          scenes: { ...BEAT_SCENES, "beat-04-weather": { startMs: 5_500, endMs: 6_500 } },
        },
      }),
    /beat-04-weather beat starts before beat-03-forecast ends/,
  )
  // Take 1's four scenes are not a take-2 timeline.
  assert.throws(
    () =>
      createTrimPlan({
        videoTimeline: {
          unit: "milliseconds",
          videoOffsetMs: 0,
          scenes: {
            author: { startMs: 2_000, endMs: 5_000 },
            prove: { startMs: 5_000, endMs: 8_000 },
            run: { startMs: 8_000, endMs: 14_000 },
            close: { startMs: 14_000, endMs: 16_500 },
          },
        },
      }),
    /invalid beat-00-title beat/,
  )
  assert.throws(
    () => createTrimPlan({ videoTimeline: { unit: "seconds", scenes: BEAT_SCENES } }),
    /milliseconds/,
  )
})

test("MP4 encodes CRF 18 H.264 with a VBV ceiling, for crisp code text under the video byte budget", async () => {
  let ffmpegArgs
  await encodeVideo({
    source: "/run/raw.webm",
    destination: "/run/output/product-loop.mp4",
    trim: { start: 2, duration: 58, posterTime: 30 },
    format: "mp4",
    async run(_command, args) {
      ffmpegArgs = args
    },
    async rename() {},
    async remove() {},
  })
  const codec = ffmpegArgs.indexOf("-c:v")
  assert.deepEqual(ffmpegArgs.slice(codec), [
    "-c:v",
    "libx264",
    "-preset",
    "slow",
    "-crf",
    "18",
    "-maxrate",
    "4000k",
    "-bufsize",
    "8000k",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    "/run/output/product-loop.mp4.tmp.mp4",
  ])
  const filter = ffmpegArgs.indexOf("-vf")
  assert.equal(ffmpegArgs[filter + 1], "fps=30,scale=1440:810:flags=lanczos")
})

test("video codec settings are frozen and an unknown format is refused before ffmpeg runs", async () => {
  assert.deepEqual(Object.keys(VIDEO_CODEC_ARGUMENTS), ["mp4", "webm"])
  assert.equal(Object.isFrozen(VIDEO_CODEC_ARGUMENTS), true)
  assert.equal(Object.isFrozen(VIDEO_CODEC_ARGUMENTS.mp4), true)
  assert.equal(Object.isFrozen(VIDEO_CODEC_ARGUMENTS.webm), true)
  let ran = false
  await assert.rejects(
    encodeVideo({
      source: "/run/raw.webm",
      destination: "/run/output/product-loop.gif",
      trim: { start: 2, duration: 58, posterTime: 30 },
      format: "gif",
      async run() {
        ran = true
      },
      async rename() {},
      async remove() {},
    }),
    /unsupported video format gif/,
  )
  assert.equal(ran, false)
})

test("WebM encodes constrained-quality VP9 to stay under the video byte budget", async () => {
  let ffmpegArgs
  await encodeVideo({
    source: "/run/raw.webm",
    destination: "/run/output/product-loop.webm",
    trim: { start: 2, duration: 14.5, posterTime: 2.75 },
    format: "webm",
    async run(_command, args) {
      ffmpegArgs = args
    },
    async rename() {},
    async remove() {},
  })
  const codec = ffmpegArgs.indexOf("-c:v")
  assert.equal(ffmpegArgs[codec + 1], "libvpx-vp9")
  assert.deepEqual(ffmpegArgs.slice(codec), [
    "-c:v",
    "libvpx-vp9",
    "-b:v",
    "2500k",
    "-crf",
    "28",
    "-maxrate",
    "3000k",
    "-bufsize",
    "6000k",
    "-deadline",
    "good",
    "-cpu-used",
    "2",
    "-row-mt",
    "1",
    "-pix_fmt",
    "yuv420p",
    "/run/output/product-loop.webm.tmp.webm",
  ])
})

test("poster encoding extracts a real frame before WebP conversion", async () => {
  const calls = []
  await encodePoster({
    source: "/capture/raw.webm",
    destination: "/repo/apps/web/public/demo/product-loop-poster.webp",
    time: 0.75,
    async run(command, args) {
      calls.push({ command, args })
    },
    async convert(source, destination) {
      calls.push({ convert: [source, destination] })
    },
    async rename(source, destination) {
      calls.push({ rename: [source, destination] })
    },
    async remove(path) {
      calls.push({ remove: path })
    },
  })

  assert.equal(calls[0].command, "ffmpeg")
  assert.ok(calls[0].args.includes("/capture/raw.webm"))
  assert.ok(calls[0].args.at(-1).endsWith(".tmp.png"))
  assert.equal(calls[0].args.includes("libwebp"), false)
  assert.deepEqual(calls[1], {
    convert: [
      "/repo/apps/web/public/demo/product-loop-poster.webp.tmp.png",
      "/repo/apps/web/public/demo/product-loop-poster.webp.tmp.webp",
    ],
  })
  assert.deepEqual(calls[2], {
    rename: [
      "/repo/apps/web/public/demo/product-loop-poster.webp.tmp.webp",
      "/repo/apps/web/public/demo/product-loop-poster.webp",
    ],
  })
  assert.deepEqual(calls[3], {
    remove: "/repo/apps/web/public/demo/product-loop-poster.webp.tmp.png",
  })
})

test("video encoders trim the recording, recheck abort before rename, and clean their temps", async () => {
  const trim = { start: 2, duration: 14.5, posterTime: 2.75 }
  for (const [name, format, destination, expectedTemporaryPaths] of [
    ["mp4", "mp4", "/run/output/product-loop.mp4", ["/run/output/product-loop.mp4.tmp.mp4"]],
    ["webm", "webm", "/run/output/product-loop.webm", ["/run/output/product-loop.webm.tmp.webm"]],
  ]) {
    const controller = new AbortController()
    const calls = []
    let ffmpegArgs
    await assert.rejects(
      encodeVideo({
        source: "/run/raw.webm",
        destination,
        trim,
        format,
        signal: controller.signal,
        async run(_command, args) {
          ffmpegArgs = args
          controller.abort(new Error(`abort ${name}`))
        },
        async convert() {
          calls.push(["convert"])
        },
        async rename(...args) {
          calls.push(["rename", ...args])
        },
        async remove(path) {
          calls.push(["remove", path])
        },
      }),
      new RegExp(`abort ${name}`),
    )
    assert.deepEqual(
      calls,
      expectedTemporaryPaths.map((path) => ["remove", path]),
    )
    const ss = ffmpegArgs.indexOf("-ss")
    assert.deepEqual(ffmpegArgs.slice(ss, ss + 6), ["-ss", "2.000", "-t", "14.500", "-i", "/run/raw.webm"])
    assert.equal(ffmpegArgs.some((arg) => /overlay|tpad|palette|gif/.test(arg)), false)
  }
})

test("fixed media publication rolls back every prior asset and pointer", async () => {
  const root = await mkdtemp(join(tmpdir(), "b4-media-publish-"))
  try {
    for (const failureAt of ["manifest", "poster", "pointer"]) {
      const caseRoot = join(root, failureAt)
      const stagedRoot = join(caseRoot, "staged")
      const fixedRoot = join(caseRoot, "fixed")
      await Promise.all([
        mkdir(stagedRoot, { recursive: true }),
        mkdir(fixedRoot, { recursive: true }),
      ])
      const entries = ["manifest", "poster", "pointer"].map((name) => ({
        name,
        stagedPath: join(stagedRoot, name),
        targetPath: join(fixedRoot, name),
      }))
      for (const entry of entries) {
        await writeFile(entry.stagedPath, `new-${entry.name}`)
        await writeFile(entry.targetPath, `old-${entry.name}`)
      }

      await assert.rejects(
        publishFixedAssets({
          entries,
          transactionId: `run-${failureAt}`,
          async afterPublish(name) {
            if (name === failureAt) throw new Error(`fail after ${name}`)
          },
        }),
        new RegExp(`fail after ${failureAt}`),
      )
      for (const entry of entries) {
        assert.equal(await readFile(entry.targetPath, "utf8"), `old-${entry.name}`)
      }
      assert.deepEqual((await readdir(fixedRoot)).sort(), ["manifest", "pointer", "poster"])
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("failed backup restoration preserves and reports the recovery file", async () => {
  const root = await mkdtemp(join(tmpdir(), "b4-media-recovery-"))
  try {
    const stagedPath = join(root, "staged")
    const targetPath = join(root, "fixed")
    const transactionId = "run-recovery"
    const backupPath = `${targetPath}.backup-${transactionId}`
    await writeFile(stagedPath, "new bytes")
    await writeFile(targetPath, "old recoverable bytes")
    let thrown
    try {
      await publishFixedAssets({
        entries: [{ name: "poster", stagedPath, targetPath }],
        transactionId,
        afterPublish() {
          throw new Error("publish failed")
        },
        rename(source, destination) {
          if (source === backupPath && destination === targetPath) {
            throw new Error("restore rename failed")
          }
          return renameFile(source, destination)
        },
      })
    } catch (error) {
      thrown = error
    }
    assert.ok(thrown instanceof AggregateError)
    assert.match(thrown.message, new RegExp(backupPath.replaceAll("/", "\\/")))
    await assert.rejects(readFile(targetPath), { code: "ENOENT" })
    assert.equal(await readFile(backupPath, "utf8"), "old recoverable bytes")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("publication preflight preserves and reports every existing recovery backup", async () => {
  const root = await mkdtemp(join(tmpdir(), "b4-media-preflight-"))
  try {
    const transactionId = "run-preflight"
    const entries = ["manifest", "pointer"].map((name) => ({
      name,
      stagedPath: join(root, `${name}.staged`),
      targetPath: join(root, `${name}.fixed`),
    }))
    for (const entry of entries) {
      await writeFile(entry.stagedPath, `new:${entry.name}`)
      await writeFile(entry.targetPath, `old:${entry.name}`)
      await writeFile(`${entry.targetPath}.backup-${transactionId}`, `recovery:${entry.name}`)
      await writeFile(`${entry.targetPath}.next-${transactionId}`, `candidate:${entry.name}`)
    }
    let thrown
    try {
      await publishFixedAssets({ entries, transactionId })
    } catch (error) {
      thrown = error
    }
    assert.ok(thrown instanceof Error)
    for (const entry of entries) {
      const backupPath = `${entry.targetPath}.backup-${transactionId}`
      assert.match(thrown.message, new RegExp(backupPath.replaceAll("/", "\\/")))
      assert.equal(await readFile(entry.targetPath, "utf8"), `old:${entry.name}`)
      assert.equal(await readFile(backupPath, "utf8"), `recovery:${entry.name}`)
      assert.equal(
        await readFile(`${entry.targetPath}.next-${transactionId}`, "utf8"),
        `candidate:${entry.name}`,
      )
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("encoding failures never mix fixed assets or the latest pointer across runs", async () => {
  const root = await mkdtemp(join(tmpdir(), "b4-media-encode-"))
  try {
    for (const failureAt of ["video", "poster", "pointer"]) {
      const repoRoot = join(root, failureAt)
      const runId = `run-${failureAt}`
      const artifactsDir = join(repoRoot, "docs/brand/demo/artifacts/runs", runId)
      const recordingsDir = join(repoRoot, "docs/brand/demo/raw-recordings/runs", runId)
      const source = join(recordingsDir, "raw.webm")
      const summaryPath = join(artifactsDir, "capture-summary.json")
      const fixedPaths = [
        join(artifactsDir, "media-manifest.json"),
        ...MEDIA_CONTRACTS.map(({ name }) =>
          join(repoRoot, `apps/web/public/demo/${name}-poster.webp`),
        ),
        join(repoRoot, "docs/brand/demo/artifacts/latest-media.json"),
      ]
      await Promise.all([
        mkdir(recordingsDir, { recursive: true }),
        mkdir(artifactsDir, { recursive: true }),
        mkdir(join(repoRoot, "apps/web/public/demo"), { recursive: true }),
        mkdir(join(repoRoot, "docs/brand"), { recursive: true }),
        mkdir(join(repoRoot, "docs/brand/demo/artifacts"), { recursive: true }),
      ])
      await writeFile(source, "raw")
      for (const path of fixedPaths) await writeFile(path, `old:${path}`)
      const summary = {
        runId,
        videoPath: source,
        videoTimeline: {
          unit: "milliseconds",
          videoOffsetMs: 0,
          scenes: BEAT_SCENES,
        },
      }
      const controller = new AbortController()

      await assert.rejects(
        encodeCaptureArtifacts({
          repoRoot,
          artifactsDir,
          recordingsDir,
          summary,
          summaryPath,
          signal: controller.signal,
          dependencies: {
            async encodeVideo({ destination }) {
              await writeFile(destination, "video")
            },
            async encodePoster({ source: posterSource, destination, time }) {
              assert.equal(posterSource, join(artifactsDir, "output/product-loop.mp4"))
              assert.equal(
                time,
                createTrimPlan({ videoTimeline: summary.videoTimeline }).posterTime,
              )
              assert.equal(time, 6.75)
              await writeFile(destination, "poster")
            },
            async validateStagedMedia(options) {
              assert.equal(options.signal, controller.signal)
            },
            async afterPhase(phase) {
              if (phase === failureAt) throw new Error(`fail after ${phase}`)
            },
          },
        }),
        new RegExp(`fail after ${failureAt}`),
      )
      for (const path of fixedPaths) {
        assert.equal(await readFile(path, "utf8"), `old:${path}`)
      }
      const fixedNames = await readdir(join(repoRoot, "apps/web/public/demo"))
      assert.equal(
        fixedNames.some((name) => /\.(?:next|backup|tmp)-/u.test(name)),
        false,
      )
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a successful encode publishes the poster, manifest and pointer, and no README animation", async () => {
  const root = await mkdtemp(join(tmpdir(), "b4-media-success-"))
  try {
    const repoRoot = root
    const runId = "run-success"
    const artifactsDir = join(repoRoot, "docs/brand/demo/artifacts/runs", runId)
    const recordingsDir = join(repoRoot, "docs/brand/demo/raw-recordings/runs", runId)
    const source = join(recordingsDir, "raw.webm")
    await Promise.all([
      mkdir(recordingsDir, { recursive: true }),
      mkdir(artifactsDir, { recursive: true }),
    ])
    await writeFile(source, "raw")
    const encoded = []
    const manifest = await encodeCaptureArtifacts({
      repoRoot,
      artifactsDir,
      recordingsDir,
      summary: {
        runId,
        videoPath: source,
        videoTimeline: { unit: "milliseconds", videoOffsetMs: 0, scenes: BEAT_SCENES },
      },
      summaryPath: join(artifactsDir, "capture-summary.json"),
      dependencies: {
        async encodeVideo({ destination, format }) {
          encoded.push(format)
          await writeFile(destination, format)
        },
        async encodePoster({ destination }) {
          encoded.push("poster")
          await writeFile(destination, "poster")
        },
        async validateStagedMedia() {},
      },
    })
    assert.deepEqual(encoded, ["mp4", "webm", "poster"])
    assert.equal(Object.hasOwn(manifest, "animation"), false)
    assert.deepEqual(Object.keys(manifest.assetHashes), ["posters"])
    assert.equal(
      manifest.assetHashes.posters["product-loop"],
      createHash("sha256").update("poster").digest("hex"),
    )
    assert.deepEqual(manifest.captions, MEDIA_CAPTIONS)
    assert.equal(
      await readFile(join(repoRoot, "apps/web/public/demo/product-loop-poster.webp"), "utf8"),
      "poster",
    )
    assert.deepEqual(
      JSON.parse(await readFile(join(repoRoot, "docs/brand/demo/artifacts/latest-media.json"), "utf8")),
      { schemaVersion: 1, runId, manifestPath: join(artifactsDir, "media-manifest.json") },
    )
    await assert.rejects(lstat(join(repoRoot, "docs/brand/product-loop.webp")), { code: "ENOENT" })
    assert.deepEqual((await readdir(join(artifactsDir, "publication"))).sort(), [
      "latest-media.json",
      "media-manifest.json",
      "product-loop-poster.webp",
    ])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("scenario prompts fit the thread title and state the aircraft fact", () => {
  // The Workbench cuts a thread title to 80 characters; the capture matches the
  // whole prompt against that title.
  assert.ok(DEMO_PROMPT.length <= 80, `DEMO_PROMPT is ${DEMO_PROMPT.length} characters`)
  for (const part of ["KSTP", "KRST", "4500", "1400Z", "N738ZU", "long-range tanks"]) {
    assert.ok(DEMO_PROMPT.includes(part), `DEMO_PROMPT names ${part}`)
  }
  assert.equal(DEMO_FILE_PROMPT, "File the flight plan.")
  assert.equal(DEMO_FIXTURES, DEMO_SCENARIO.fixtures)
  assert.equal(DEMO_PLAN_ANSWER, DEMO_SCENARIO.planAnswer)
  assert.deepEqual(DEMO_PLAN_TOOLS, DEMO_SCENARIO.planTools)
})

const NAVLOG_TEMPLATE = fileURLToPath(
  new URL("../../../packages/devkit/templates/app-navlog/", import.meta.url),
)

/** The storyboard's files, read from the navlog template the scaffold copies. */
function templateFiles() {
  return Object.fromEntries(
    storyboardPaths().map((path) => [path, readFileSync(join(NAVLOG_TEMPLATE, path), "utf8")]),
  )
}

const DIRECTOR_WORDMARK = '<svg viewBox="-5 -5 522 115"><circle r="17"/></svg>'

/** Minimal sources that satisfy every focal pattern, with markup to escape. */
function syntheticFiles() {
  const files = {}
  for (const beat of STORYBOARD) {
    for (const pane of beat.panes ?? []) {
      const focal = {
        "server/src/app/navlog/index.ts":
          '  tools: { deny: ["runBash"], approve: [{ tool: "fileFlightPlan", allowAlways: false }] },',
        "server/src/tools/computeNavlog.ts":
          "      const choice = chooseProduct(products, midMs, now)\n  let navlog = navlogOf({ ...base, winds: first }, clock)",
        "server/src/lib/forecast/verdict.ts":
          '    if (atTime === "IFR" || atTime === "LIFR") noGo.push(`${a.id} ${atTime} ${when}`)',
        "server/src/lib/navlog.ts": "      const tri = solveWindTriangle({",
        "server/src/app/navlog/memory.ts": '  scope: ["workspace", "route"],',
      }[pane.path]
      files[pane.path] = `// ${pane.path} <Generic>\nexport default x\n${focal}\n})`
    }
  }
  return files
}

test("storyboard follows the spec's twelve beats, frozen", () => {
  assert.deepEqual(
    STORYBOARD.map(({ id, kind, headline }) => [id, kind, headline]),
    [
      ["title", "title", "navlog"],
      ["agent", "code", "One file is the agent."],
      ["ask", "app", "Ask for a flight."],
      ["forecast", "code", "Code computes the weather."],
      ["weather", "app", "Weather, computed and judged."],
      ["tools", "code", "Tools do the math."],
      ["navlog", "app", "A real navlog."],
      ["gate", "code", "Filing needs a yes."],
      ["file", "app", "Approve once."],
      ["memory", "code", "It remembers you."],
      ["reload", "app", "Reload. Still there."],
      ["close", "close", "Ridiculous speed. Readable code."],
    ],
  )
  assert.equal(STORYBOARD[0].subtitle, "A VFR flight planner, built with B4.run")
  assert.equal(new Set(STORYBOARD.map((beat) => beat.id)).size, STORYBOARD.length)
  assert.equal(Object.isFrozen(STORYBOARD), true)
  for (const beat of STORYBOARD) {
    assert.equal(Object.isFrozen(beat), true, beat.id)
    assert.equal(Number.isInteger(beat.holdMs) && beat.holdMs > 0, true, beat.id)
    if (beat.kind !== "title") {
      assert.equal(beat.headline.split(" ").length >= 2 && beat.headline.split(" ").length <= 5, true)
    }
    if (beat.kind === "code") {
      assert.equal(beat.panes.length === 1 || beat.panes.length === 2, true, beat.id)
      assert.equal(Object.isFrozen(beat.panes), true)
      for (const pane of beat.panes) {
        assert.equal(Object.isFrozen(pane), true)
        assert.match(pane.path, /^server\/src\/.+\.ts$/)
        assert.equal(pane.focal instanceof RegExp, true)
      }
    } else {
      assert.equal(beat.panes, undefined, beat.id)
    }
    if (beat.kind === "app") {
      assert.equal(Object.hasOwn(APP_FOCUS, beat.focus), true, beat.id)
      assert.equal(APP_ACTIONS.includes(beat.action), true, beat.id)
    } else {
      assert.equal(beat.focus ?? beat.action, undefined, beat.id)
    }
  }
  assert.deepEqual(
    STORYBOARD.filter((beat) => beat.kind === "app").map((beat) => beat.action),
    [...APP_ACTIONS],
  )
  assert.deepEqual(storyboardPaths(), [
    "server/src/app/navlog/index.ts",
    "server/src/tools/computeNavlog.ts",
    "server/src/lib/forecast/verdict.ts",
    "server/src/lib/navlog.ts",
    "server/src/app/navlog/memory.ts",
  ])
})

test("app camera presets are the seven named regions, as data", () => {
  assert.deepEqual(Object.keys(APP_FOCUS), [
    "rest",
    "todos",
    "weather",
    "map",
    "sheet",
    "approval",
    "memory",
  ])
  assert.deepEqual(APP_FOCUS.rest, { scale: 1, origin: "50% 50%" })
  // The sheet holds its bottom-right corner, so the zoom never crops the
  // sheet's right side (the poster comes from that beat).
  assert.deepEqual(APP_FOCUS.sheet, { scale: 1.38, origin: "100% 100%" })
  // The weather framing holds the top-right corner: the strip and, below it,
  // the sheet's GO card.
  assert.deepEqual(APP_FOCUS.weather, { scale: 1.4, origin: "100% 0%" })
  // The memory framing holds the dock's top: its header and the memory panel.
  assert.deepEqual(APP_FOCUS.memory, { scale: 1.55, origin: "2% 0%" })
  assert.equal(Object.isFrozen(APP_FOCUS), true)
  for (const [name, preset] of Object.entries(APP_FOCUS)) {
    assert.equal(Object.isFrozen(preset), true, name)
    assert.equal(preset.scale >= 1 && preset.scale <= 2, true, name)
    const [x, y] = preset.origin.split(" ").map((part) => Number(part.replace(/%$/, "")))
    assert.match(preset.origin, /^\d+(?:\.\d+)?% \d+(?:\.\d+)?%$/, name)
    assert.equal(x >= 0 && x <= 100 && y >= 0 && y <= 100, true, name)
  }
})

test("every storyboard focal pattern matches exactly its intended line of the real template", () => {
  const intended = {
    agent: [
      '  tools: { deny: ["runBash"], approve: [{ tool: "fileFlightPlan", allowAlways: false }] },',
    ],
    forecast: [
      "      const choice = chooseProduct(products, midMs, now)",
      '    if (atTime === "IFR" || atTime === "LIFR") noGo.push(`${a.id} ${atTime} ${when}`)',
    ],
    tools: [
      "  let navlog = navlogOf({ ...base, winds: first }, clock)",
      "      const tri = solveWindTriangle({",
    ],
    gate: [
      '  tools: { deny: ["runBash"], approve: [{ tool: "fileFlightPlan", allowAlways: false }] },',
    ],
    memory: ['  scope: ["workspace", "route"],'],
  }
  const files = templateFiles()
  for (const beat of STORYBOARD.filter((candidate) => candidate.kind === "code")) {
    beat.panes.forEach((pane, at) => {
      const matches = files[pane.path].split("\n").filter((line) => pane.focal.test(line))
      assert.deepEqual(matches, [intended[beat.id][at]], `${beat.id} ${pane.path}`)
    })
  }
  // The gate beat marks the approve part of the line the agent beat marks whole.
  const route = files["server/src/app/navlog/index.ts"].split("\n")
  const toolsLine = route.find((line) => STORYBOARD[1].panes[0].focal.test(line))
  assert.equal(
    toolsLine.match(STORYBOARD[7].panes[0].focal)[0],
    'approve: [{ tool: "fileFlightPlan", allowAlways: false }]',
  )
})

test("windowAround keeps a fixed-size window around the index, clamped to the file", () => {
  const lines = Array.from({ length: 40 }, (_, at) => `line-${at}`)
  assert.deepEqual(windowAround(lines, 20, { before: 3, after: 2 }), {
    lines: lines.slice(17, 23),
    start: 17,
    focusIndex: 3,
  })
  assert.deepEqual(windowAround(lines, 1, { before: 3, after: 2 }), {
    lines: lines.slice(0, 6),
    start: 0,
    focusIndex: 1,
  })
  assert.deepEqual(windowAround(lines, 39, { before: 3, after: 2 }), {
    lines: lines.slice(34, 40),
    start: 34,
    focusIndex: 5,
  })
  assert.deepEqual(windowAround(lines.slice(0, 4), 2, { before: 3, after: 2 }), {
    lines: lines.slice(0, 4),
    start: 0,
    focusIndex: 2,
  })
  assert.throws(() => windowAround(lines, 40, { before: 1, after: 1 }), /index/)
})

test("snapWindowStart moves a window to a block boundary, back first, then forward", () => {
  const lines = [
    "import x", // 0
    "", // 1
    "function a() {", // 2
    "  one", // 3
    "  two", // 4
    "  three", // 5
    "}", // 6
    "/**", // 7
    " * doc", // 8
    " */", // 9
    "function b() {", // 10
    "  focal", // 11
    "}", // 12
  ]
  // Back to the doc comment that opens b.
  assert.equal(snapWindowStart(lines, 9, 11, 5), 7)
  // Back to the line after a blank.
  assert.equal(snapWindowStart(lines, 4, 5, 6), 2)
  // Already on a boundary.
  assert.equal(snapWindowStart(lines, 2, 5, 6), 2)
  // Never so far back that the focal line would leave the window.
  assert.equal(snapWindowStart(lines, 8, 11, 3), 8)
  const deep = ["a {", ...Array.from({ length: 10 }, (_, at) => `  x${at}`), "", "b {", "  focal", "}"]
  // Nothing within reach behind it: forward to "b {", keeping a line above the focal one.
  assert.equal(snapWindowStart(deep, 10, 13, 3), 12)
  // Nothing either way: unchanged.
  assert.equal(snapWindowStart(deep, 5, 8, 4), 5)
})

test("director renders a layer per code beat from the real template, escaped and focal-marked", () => {
  const files = templateFiles()
  const html = renderDirector({ files, wordmark: DIRECTOR_WORDMARK })
  const codeBeats = STORYBOARD.filter((beat) => beat.kind === "code")
  for (const beat of codeBeats) {
    const layer = html.match(
      new RegExp(`<div class="layer code[^"]*" data-layer="${beat.id}"[^>]*>([\\s\\S]*?)</section></div>`),
    )
    assert.ok(layer, beat.id)
    assert.equal(layer[1].match(/class="focus"/g)?.length, beat.panes.length, beat.id)
    for (const pane of beat.panes) assert.ok(layer[1].includes(`<div class="strip">${pane.path}</div>`))
    if (beat.panes.length === 2) assert.match(layer[0], /class="layer code two"/)
  }
  assert.equal(
    html.match(/class="focus"/g)?.length,
    codeBeats.reduce((sum, beat) => sum + beat.panes.length, 0),
  )
  // Escaped, never raw: computeNavlog.ts has arrow types, the route has template literals.
  assert.ok(html.includes("(navlog: Navlog): LegWind[] =&gt;"))
  assert.equal(html.includes("LegWind[] =>"), false)
  assert.ok(html.includes('<span class="hit part">approve: [{ tool: &quot;fileFlightPlan&quot;, allowAlways: false }]</span>'))
  assert.ok(html.includes('<span class="hit">const tri = solveWindTriangle({</span>'))
  // A long file shows a window: navlog.ts is far longer than one pane.
  const navlogPane = html.match(/<div class="strip">server\/src\/lib\/navlog\.ts<\/div><pre>([\s\S]*?)<\/pre>/)[1]
  assert.equal(navlogPane.split("\n").length, CODE_PANE_LINES.two)
  assert.match(navlogPane, /const tri = solveWindTriangle/)
  assert.doesNotMatch(navlogPane, /^import /m)
  // Windows open on a block boundary, never mid-function: navlog.ts on the
  // cruise branch, verdict.ts on the line after its floor's lists open.
  assert.match(navlogPane, /^ {4}if \(cruiseDistance &gt; 0\) \{\n/)
  const verdictPane = html.match(
    /<div class="strip">server\/src\/lib\/forecast\/verdict\.ts<\/div><pre>([\s\S]*?)<\/pre>/,
  )[1]
  assert.match(verdictPane, /^ {2}const caution: string\[\] = \[\]\n/)
  assert.match(verdictPane, /if \(atTime === &quot;IFR&quot; \|\| atTime === &quot;LIFR&quot;\) noGo\.push/)
  // A short file shows whole.
  const memoryPane = html.match(/<div class="strip">server\/src\/app\/navlog\/memory\.ts<\/div><pre>([\s\S]*?)<\/pre>/)[1]
  assert.match(memoryPane, /^import \{ defineMemory \}/)
  assert.match(memoryPane, /^\}\)$/m)
})

test("director page holds the title card, the Workbench iframe, the close and the tokens, with no header or act chip", () => {
  const html = renderDirector({ files: syntheticFiles(), wordmark: DIRECTOR_WORDMARK })
  assert.ok(html.includes("&lt;Generic&gt;"))
  assert.equal(html.includes("<Generic>"), false)
  const title = html.match(/<div class="title">([\s\S]*?)<\/div><\/div>\n/)[1]
  // "navlog" is the hero; the wordmark belongs to the close alone.
  assert.ok(title.startsWith('<div class="name">'))
  assert.equal(
    title.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
    "navlog A VFR flight planner, built with B4.run",
  )
  assert.equal(html.match(/<svg viewBox="-5 -5 522 115">/g)?.length, 1)
  assert.match(html, /\.title \.name \{[^}]*letter-spacing: -0\.045em;/)
  assert.match(html, /<iframe name="workbench" src="about:blank"/)
  assert.equal(html.match(/<iframe/g)?.length, 1)
  for (const token of ["#f5f4f0", "#111111", "#17181b", "#b4ce37", "#75796a"]) {
    assert.match(html, new RegExp(token, "i"))
  }
  for (const font of Object.keys(DIRECTOR_FONTS)) assert.match(html, new RegExp(`fonts/${font.replace(".", "\\.")}`))
  assert.match(html, /npm create b4-app@latest my-agent/)
  assert.match(html, /Ridiculous speed\. Readable code\./)
  assert.match(html, /<div class="sweep"><\/div>/)
  assert.match(html, /window\.director = \{ ready: true, reset, play, focus \}/)
  assert.ok(html.includes(JSON.stringify(APP_FOCUS)))
  assert.doesNotMatch(html, /<header|\bact-chip\b|\bAUTHOR\b|\bPROVE\b/)
  assert.doesNotMatch(html, /border-radius:\s*(?!50%)\d/)
  assert.doesNotMatch(html, /box-shadow:\s*0 \d/)
})

test("director page keeps the take-1 runtime fixes", () => {
  const html = renderDirector({ files: syntheticFiles(), wordmark: DIRECTOR_WORDMARK })
  // The sweep and its dot stay hidden until the close.
  assert.ok(html.includes(".sweep { visibility: hidden;"))
  assert.ok(html.includes(".closing .sweep { left: 0; visibility: visible; }"))
  // The focal bar sits behind its line, not over the code.
  assert.ok(html.includes(".focus { position: relative; z-index: 0; }"))
  assert.ok(html.includes(".roll { overflow: hidden; height: 1.12em; }"))
  // Code renders as typed, and a marked layer dims everything but its focal
  // hit: the whole focal line, or only the hit when it is part of a line.
  assert.match(html, /pre \{[^}]*font-variant-ligatures: none;/)
  assert.ok(html.includes(".marked pre { color: var(--panel-dim); }"))
  assert.ok(html.includes(".marked .focus { color: var(--panel-ink); }"))
  assert.ok(html.includes(".marked .focus:has(> .hit.part) { color: var(--panel-dim); }"))
  assert.ok(html.includes(".marked .hit { color: var(--panel-ink); }"))
  // Two panes never zoom; the framing never leaves the strip or a pane's start.
  assert.match(html, /CODE_ZOOM = \{ one: 1\.4, two: 1 \}/)
  assert.ok(html.includes("x: clamp(Math.min(0, W - MARGIN - s * x1), -s * x0, 0)"))
  assert.ok(html.includes("y: clamp(Math.min(0, H - MARGIN - s * y1), H - s * H, 0)"))
  assert.match(html, /\.stage \{[^}]*overflow: clip;/)
  assert.match(html, /\.frame \{[^}]*overflow: clip;/)
  // The camera's origin never changes: it moves by translate + scale about 0 0,
  // so no zoom, in or out or between presets, can jump.
  assert.match(html, /\.camera \{[^}]*transform-origin: 0 0;/)
  assert.doesNotMatch(html, /transformOrigin/)
  // Layers stack in DOM order; the Workbench layer is last so it takes clicks.
  const layers = [...html.matchAll(/data-layer="([a-z-]+)"/g)].map((match) => match[1])
  assert.deepEqual(layers, [
    ...STORYBOARD.filter((beat) => beat.kind === "code").map((beat) => beat.id),
    "app",
  ])
  assert.ok(html.includes(".layer:not(.on) { pointer-events: none; }"))
  // Preparation state: the frame in place with the Workbench showing.
  assert.match(html, /<div class="stage prep">/)
  assert.match(html, /<div class="layer app on" data-layer="app">/)
})

test("headline roll moves the outgoing line wholly out of its window and fades it", () => {
  const html = renderDirector({ files: syntheticFiles(), wordmark: DIRECTOR_WORDMARK })
  // One line is exactly one window tall, so a roll of one window leaves
  // nothing of the outgoing line above the incoming one.
  assert.ok(html.includes(".rolling .lines { transform: translateY(-1.12em); }"))
  assert.match(html, /\.lines > div \{ height: 1\.12em; overflow: hidden;/)
  assert.ok(html.includes(".rolling .lines > div:first-child:not(:last-child) { opacity: 0; }"))
})

test("two panes share the frame by need and never narrow below their focal line", () => {
  const files = templateFiles()
  const html = renderDirector({ files, wordmark: DIRECTOR_WORDMARK })
  for (const beat of STORYBOARD.filter((entry) => entry.panes?.length === 2)) {
    const style = new RegExp(`data-layer="${beat.id}" style="grid-template-columns: ([^"]+)"`).exec(
      html,
    )?.[1]
    assert.ok(style, beat.id)
    const columns = [...style.matchAll(/minmax\(calc\((\d+)ch \+ 40px\), (\d+)fr\)/g)]
    assert.equal(columns.length, 2, beat.id)
    for (const [index, pane] of beat.panes.entries()) {
      const focal = files[pane.path].split("\n").find((line) => pane.focal.test(line))
      assert.equal(Number(columns[index][1]), focal.trimEnd().length + 1, `${beat.id} pane ${index}`)
      assert.ok(Number(columns[index][2]) <= 100, `${beat.id} pane ${index} need`)
    }
  }
  assert.deepEqual(
    twoPaneColumns([
      { focalChars: 70, needChars: 100 },
      { focalChars: 40, needChars: 82 },
    ]),
    "minmax(calc(70ch + 40px), 100fr) minmax(calc(40ch + 40px), 82fr)",
  )
  // The ch unit is the panes' monospace, and a line too long fades out.
  assert.ok(html.includes('.two { font: 400 14px/1 "JetBrains Mono"'))
  assert.match(html, /\.two pre \{ -webkit-mask-image: linear-gradient\(to right, #000 calc\(100% - 24px\), transparent\);/)
})

test("director refuses a missing file, a missing focal line and an ambiguous one", () => {
  const files = syntheticFiles()
  const { "server/src/lib/navlog.ts": _removed, ...missing } = files
  assert.throws(
    () => renderDirector({ files: missing, wordmark: DIRECTOR_WORDMARK }),
    /storyboard beat "tools" needs server\/src\/lib\/navlog\.ts, which files does not include/,
  )
  assert.throws(
    () =>
      renderDirector({
        files: { ...files, "server/src/app/navlog/memory.ts": "export default defineMemory({})" },
        wordmark: DIRECTOR_WORDMARK,
      }),
    /storyboard beat "memory": no line of server\/src\/app\/navlog\/memory\.ts matches/,
  )
  assert.throws(
    () =>
      renderDirector({
        files: {
          ...files,
          "server/src/tools/computeNavlog.ts": [
            "      const choice = chooseProduct(products, midMs, now)",
            "  let navlog = navlogOf({ ...base, winds: first }, clock)",
            "  let navlog = navlogOf({ ...base, winds: first }, clock)",
          ].join("\n"),
        },
        wordmark: DIRECTOR_WORDMARK,
      }),
    /storyboard beat "tools": 2 lines of server\/src\/tools\/computeNavlog\.ts match/,
  )
  assert.throws(() => renderDirector({ files: null, wordmark: DIRECTOR_WORDMARK }), /files must be an object/)
  assert.throws(() => renderDirector({ files, wordmark: "" }), /wordmark must be a non-empty string/)
})

test("wordmark comes from the ink SVG master without its title or description", () => {
  const svg = wordmarkSvg()
  assert.match(svg, /^<svg /)
  assert.match(svg, /viewBox="-5 -5 522 115"/)
  assert.doesNotMatch(svg, /<title>|<desc>/)
  assert.match(svg, /fill="#111111"/)
})

class FakeChild extends EventEmitter {
  constructor(pid = 4321) {
    super()
    this.pid = pid
    this.exitCode = null
    this.signalCode = null
  }

  exit(code = 0) {
    this.exitCode = code
    this.emit("exit", code, null)
  }
}

class ExitDuringListenerChild extends FakeChild {
  once(event, listener) {
    if (event === "exit" && this.exitCode === null) this.exitCode = 23
    return super.once(event, listener)
  }
}

test("encoder command owns and joins an aborted ffmpeg child", async () => {
  const child = new FakeChild(7654)
  const controller = new AbortController()
  const stopped = []
  const command = runEncoderCommand("ffmpeg", ["-version"], {
    signal: controller.signal,
    spawn: () => child,
    stop: async (ownedChild) => {
      stopped.push(ownedChild.pid)
      ownedChild.exit(0)
    },
  })
  controller.abort(new Error("encoding cancelled"))
  await assert.rejects(command, /encoding cancelled/)
  assert.deepEqual(stopped, [7654])
})

function manualTimers() {
  const scheduled = []
  return {
    scheduled,
    timers: {
      setTimeout(callback, delay) {
        const handle = { callback, delay, cleared: false }
        scheduled.push(handle)
        return handle
      },
      clearTimeout(handle) {
        handle.cleared = true
      },
    },
  }
}

test("spawnManaged delegates one command to the injected spawn function", () => {
  const child = new FakeChild()
  const calls = []
  const result = spawnManaged("npm", ["test"], {
    spawn(command, args, options) {
      calls.push({ command, args, options })
      return child
    },
    options: { cwd: "/tmp/demo" },
  })

  assert.equal(result, child)
  assert.deepEqual(calls, [
    {
      command: "npm",
      args: ["test"],
      options: { cwd: "/tmp/demo", stdio: "pipe" },
    },
  ])
})

test("waitForHttp resolves when the injected fetch reports readiness", async () => {
  const child = new FakeChild()
  const { timers } = manualTimers()
  const calls = []
  await waitForHttp("http://127.0.0.1:3002/health", child, {
    fetch: async (url) => {
      calls.push(url)
      return { ok: true }
    },
    timers,
    timeoutMs: 500,
    intervalMs: 10,
  })
  assert.deepEqual(calls, ["http://127.0.0.1:3002/health"])
})

test("waitForHttp rejects when the managed child exits before readiness", async () => {
  const child = new FakeChild()
  const { timers } = manualTimers()
  const readiness = waitForHttp("http://127.0.0.1:3002/health", child, {
    fetch: async () => {
      throw new Error("not ready")
    },
    timers,
    timeoutMs: 500,
    intervalMs: 10,
  })
  child.exit(1)
  await assert.rejects(readiness, /exited before .* became ready.*code 1/)
})

test("waitForHttp rejects when the managed child already exited by signal", async () => {
  const child = new FakeChild()
  child.signalCode = "SIGTERM"
  let fetchCalls = 0
  await assert.rejects(
    waitForHttp("http://127.0.0.1:3002/health", child, {
      fetch: async () => {
        fetchCalls += 1
        return { ok: true }
      },
    }),
    /already exited with signal SIGTERM/,
  )
  assert.equal(fetchCalls, 0)
})

test("waitForHttp catches exit state that changes while its listener is installed", async () => {
  const child = new ExitDuringListenerChild()
  let fetchCalls = 0
  await assert.rejects(
    waitForHttp("http://127.0.0.1:3002/health", child, {
      fetch: async () => {
        fetchCalls += 1
        return { ok: true }
      },
    }),
    /already exited with code 23/,
  )
  assert.equal(fetchCalls, 0)
})

test("waitForHttp rejects on the injected readiness timeout", async () => {
  const child = new FakeChild()
  const { scheduled, timers } = manualTimers()
  const readiness = waitForHttp("http://127.0.0.1:3002/health", child, {
    fetch: async () => {
      throw new Error("not ready")
    },
    timers,
    timeoutMs: 500,
    intervalMs: 10,
  })
  const timeout = scheduled.find(({ delay }) => delay === 500)
  assert.ok(timeout)
  timeout.callback()
  await assert.rejects(readiness, /Timed out after 500ms waiting for/)
})

test("waitForHttp aborts an in-flight probe and removes readiness listeners", async () => {
  const child = new FakeChild()
  const { timers } = manualTimers()
  const controller = new AbortController()
  const cancellation = new Error("cancel readiness probe")
  let probeAborted = false
  const readiness = waitForHttp("http://127.0.0.1:3002/health", child, {
    fetch: (_url, options) =>
      new Promise((_, reject) => {
        assert.equal(options.signal, controller.signal)
        options.signal.addEventListener(
          "abort",
          () => {
            probeAborted = true
            reject(options.signal.reason)
          },
          { once: true },
        )
      }),
    timers,
    timeoutMs: 500,
    intervalMs: 10,
    signal: controller.signal,
  })
  controller.abort(cancellation)

  await assert.rejects(readiness, (error) => error === cancellation)
  assert.equal(probeAborted, true)
  assert.equal(child.listenerCount("exit"), 0)
  assert.equal(child.listenerCount("error"), 0)
})

test("stopManaged sends SIGTERM and clears its timeout when the child exits", async () => {
  const child = new FakeChild(4321)
  const { scheduled, timers } = manualTimers()
  const signals = []
  const stopped = stopManaged(child, {
    kill(pid, signal) {
      signals.push([pid, signal])
    },
    timers,
    timeoutMs: 250,
  })
  assert.deepEqual(signals, [[4321, "SIGTERM"]])
  child.exit(0)
  await stopped
  assert.equal(scheduled[0]?.cleared, true)
  assert.deepEqual(signals, [[4321, "SIGTERM"]])
})

test("stopManaged does not signal a child that already exited by signal", async () => {
  const child = new FakeChild(4321)
  child.signalCode = "SIGTERM"
  const signals = []
  await stopManaged(child, {
    kill(pid, signal) {
      signals.push([pid, signal])
    },
  })
  assert.deepEqual(signals, [])
})

test("stopManaged catches exit state that changes while its listener is installed", async () => {
  const child = new ExitDuringListenerChild(4321)
  const signals = []
  await stopManaged(child, {
    kill(pid, signal) {
      signals.push([pid, signal])
    },
  })
  assert.deepEqual(signals, [])
})

test("stopManaged waits for confirmed child close after escalating its known PID", async () => {
  const child = new FakeChild(9876)
  const { scheduled, timers } = manualTimers()
  const signals = []
  let settled = false
  const stopped = stopManaged(child, {
    kill(pid, signal) {
      signals.push([pid, signal])
    },
    timers,
    timeoutMs: 250,
    confirmationTimeoutMs: 100,
  })
  void stopped.then(
    () => {
      settled = true
    },
    () => {
      settled = true
    },
  )
  assert.equal(scheduled[0]?.delay, 250)
  scheduled[0].callback()
  await Promise.resolve()
  assert.deepEqual(signals, [
    [9876, "SIGTERM"],
    [9876, "SIGKILL"],
  ])
  assert.equal(settled, false)
  assert.equal(scheduled[1]?.delay, 100)
  child.emit("close", null, "SIGKILL")
  await stopped
  assert.equal(settled, true)
})

test("stopManaged rejects when SIGKILL termination is not confirmed in time", async () => {
  const child = new FakeChild(9876)
  const { scheduled, timers } = manualTimers()
  const stopped = stopManaged(child, {
    kill() {},
    timers,
    timeoutMs: 250,
    confirmationTimeoutMs: 100,
  })
  scheduled[0].callback()
  assert.equal(scheduled[1]?.delay, 100)
  scheduled[1].callback()
  await assert.rejects(stopped, /Managed child PID 9876 did not exit within 100ms after SIGKILL/)
})

// What the chat shows of the planning answer: its closing Prose, verbatim.
const EXPECTED_ANSWER = DEMO_SCENARIO.planAnswerText

/** A fixed capture clock, well clear of 1400Z: the scenario resolves "1400Z" to the same day. */
const CAPTURE_NOW = Date.UTC(2026, 9, 8, 7, 30)
const CAPTURE_SCENARIO = demoScenario({ now: CAPTURE_NOW })
const AWC_STUB_URL = "http://127.0.0.1:4050"

const scenarioFor = (now) => demoScenario({ now })

function orchestrationFixture({ failAt, awcHits, firstFrameEpochMs } = {}) {
  const operations = []
  const writes = []
  const renames = []
  const stopped = []
  const childEnvironments = []
  const actions = []
  const closes = []
  const workspaceRoot = "/tmp/b4-demo-unit-abc123"
  const appRoot = `${workspaceRoot}/my-agent`
  const server = { name: "server" }
  const workbench = { name: "workbench" }
  const aimock = {
    baseUrl: "http://127.0.0.1:4040/v1",
    async close() {
      operations.push("close aimock")
    },
  }
  let aimockFixtures
  const awcStub = {
    baseUrl: AWC_STUB_URL,
    now: undefined,
    hits:
      awcHits ??
      Object.fromEntries(
        ["airport", "metar", "taf", "windtemp", "gairmet", "airsigmet"].map((name) => [name, 1]),
      ),
    async close() {
      operations.push("close AWC stub")
    },
  }
  let assignedPort = 4100
  let monotonicNow = 0

  const adapters = {
    commands: {
      async checkToolchain() {
        operations.push("check toolchain")
        return { node: "v24.19.0", pnpm: "10.33.0" }
      },
      async build() {
        operations.push("build")
      },
      async scaffold(options) {
        operations.push("scaffold --mode internal")
        assert.equal(options.appRoot, appRoot)
      },
      async install(options) {
        operations.push("install")
        assert.equal(options.appRoot, appRoot)
      },
      async test(options) {
        operations.push("npm test")
        assert.equal(options.appRoot, appRoot)
        return {
          stdout: [
            `\u001B[32mPASS\u001B[39m ${appRoot}/server/test/navlog.test.ts 143ms`,
            "\u2713 splits the first leg into a climb segment and a cruise segment 1.27s",
            "Tests 7 passed",
          ].join("\n"),
          stderr: "",
          exitCode: 0,
        }
      },
    },
    filesystem: {
      async mkdtemp() {
        return workspaceRoot
      },
      async mkdir() {},
      async writeFile(path, contents) {
        writes.push({ path, contents })
        if (path.endsWith("capture-summary.json")) {
          operations.push("write summary")
        }
      },
      async rename(from, to) {
        renames.push({ from, to })
        operations.push("publish summary")
      },
      async readFile(path) {
        const source = storyboardPaths().find((candidate) => path === `${appRoot}/${candidate}`)
        if (source !== undefined) return readFileSync(join(NAVLOG_TEMPLATE, source), "utf8")
        if (path.endsWith(".ttf")) {
          return Buffer.from(`font:${path.split("/").at(-1)}`)
        }
        throw new Error(`unexpected read: ${path}`)
      },
      async rm(path) {
        operations.push(`remove ${path}`)
      },
    },
    processes: {
      async startAimock(fixtures) {
        operations.push("start aimock")
        aimockFixtures = fixtures
        return aimock
      },
      async startAwcStub({ now }) {
        operations.push("start AWC stub")
        // One clock: the stub's now is the one aimock's script was built from.
        assert.deepEqual(aimockFixtures, demoScenario({ now }).fixtures)
        awcStub.now = now
        return awcStub
      },
      async getPort(excluded) {
        const port = assignedPort++
        assert.equal(excluded.has(port), false)
        operations.push(`assign port ${port}`)
        return port
      },
      async startB4(options) {
        operations.push("start B4.run server")
        assert.equal(options.cwd, `${appRoot}/server`)
        childEnvironments.push({ service: "server", env: options.env })
        return server
      },
      async startWorkbench(options) {
        operations.push("start Workbench")
        assert.equal(options.cwd, `${appRoot}/web`)
        childEnvironments.push({ service: "workbench", env: options.env })
        return workbench
      },
      async stop(child) {
        stopped.push(child)
        operations.push(`stop ${child.name}`)
      },
    },
    browser: {
      async open(options) {
        const firstFrame = firstFrameEpochMs ?? Date.now()
        assert.deepEqual(options.viewport, { width: 1440, height: 810 })
        assert.match(
          options.recordingsDir,
          /docs\/brand\/demo\/raw-recordings\/runs\/[A-Za-z0-9_-]+$/,
        )
        return {
          async openDirector({ origin, html, fonts }) {
            operations.push("open director")
            assert.equal(origin, "http://127.0.0.1:4101")
            assert.match(html, /export default agent\(\{/)
            for (const path of storyboardPaths()) {
              assert.ok(html.includes(`<div class="strip">${path}</div>`), path)
            }
            assert.match(
              html,
              /<span class="hit">let navlog = navlogOf\(\{ \.\.\.base, winds: first \}, clock\)<\/span>/,
            )
            assert.doesNotMatch(html, /b4-demo-unit-abc123/)
            assert.equal(html.includes("\u001B"), false)
            assert.deepEqual(Object.keys(fonts), [
              "Inter-400.ttf",
              "Inter-600.ttf",
              "JetBrainsMono-400.ttf",
            ])
          },
          async prepareWorkbench(options) {
            operations.push("prepare Workbench")
            assert.equal(options.url, "http://127.0.0.1:4101")
            assert.equal(options.prompt, DEMO_PROMPT)
          },
          async play({ beat }) {
            operations.push(`play ${beat}`)
          },
          async focus({ target }) {
            operations.push(`focus ${target}`)
          },
          async sendPlan(options) {
            operations.push("send plan")
            actions.push(["sendPlan", options])
            assert.equal(options.prompt, DEMO_PROMPT)
            assert.deepEqual(options.todos, DEMO_SCENARIO.todos)
            assert.deepEqual(options.tools, DEMO_PLAN_TOOLS)
            assert.equal(options.answer, scenarioFor(awcStub.now).planAnswerText)
            if (failAt === "scenario") throw new Error("scenario failed")
            return { threadId: "thread-unit-1" }
          },
          async showWeather(options) {
            operations.push("show weather")
            actions.push(["showWeather", options])
          },
          async showNavlog(options) {
            operations.push("show navlog")
            actions.push(["showNavlog", options])
          },
          async requestFiling(options) {
            operations.push("request filing")
            actions.push(["requestFiling", options])
            if (failAt === "approval") throw new Error("approval card missing")
          },
          async allowOnce(options) {
            operations.push("allow once")
            actions.push(["allowOnce", options])
          },
          async showMemory(options) {
            operations.push("show memory")
            actions.push(["showMemory", options])
          },
          async reloadAndRestore(options) {
            operations.push("reload")
            actions.push(["reloadAndRestore", options])
            assert.equal(options.threadId, "thread-unit-1")
            return { connectUrl: "http://127.0.0.1:4101/api/copilotkit/agent/default/connect" }
          },
          async close(closeOptions) {
            operations.push("close browser")
            closes.push(closeOptions)
            return {
              videoPath: `${options.recordingsDir}/screencast.mp4`,
              screencast: { format: "png", scale: 2, frameCount: 9, firstFrameEpochMs: firstFrame },
            }
          },
        }
      },
    },
    timing: {
      now() {
        monotonicNow += 1
        return monotonicNow
      },
      async sleep() {},
    },
  }

  return {
    actions,
    adapters,
    aimock,
    appRoot,
    awcStub,
    childEnvironments,
    closes,
    operations,
    renames,
    stopped,
    workspaceRoot,
    writes,
  }
}

/**
 * Every storyboard beat, played in order, with each app beat's real action and
 * camera moves. `play` eases an app beat to its own preset first: the ask beat
 * starts at rest (Send is on screen) and the filing beat on the approval
 * framing (the composer and the card are both on screen), so neither moves to
 * click.
 */
const BEAT_OPERATIONS = [
  "play 0",
  "play 1",
  "play 2",
  "send plan",
  "focus todos",
  "play 3",
  "play 4",
  "show weather",
  "play 5",
  "play 6",
  "show navlog",
  "focus sheet",
  "play 7",
  "play 8",
  "request filing",
  "allow once",
  "play 9",
  "play 10",
  "show memory",
  "focus rest",
  "reload",
  "focus sheet",
  "play 11",
]

test("capture orchestrates the real-product phases in exact order and cleans up", async () => {
  const fixture = orchestrationFixture()
  const result = await captureDemo({
    repoRoot: "/repo",
    parentEnv: { PATH: "/bin", HOME: "/home/test", LANG: "en_US.UTF-8" },
    adapters: fixture.adapters,
    recordOnly: true,
    wallClock: () => CAPTURE_NOW,
  })

  assert.deepEqual(fixture.operations, [
    "check toolchain",
    "build",
    "scaffold --mode internal",
    "install",
    "npm test",
    "start aimock",
    "start AWC stub",
    "assign port 4100",
    "start B4.run server",
    "assign port 4101",
    "start Workbench",
    "open director",
    "prepare Workbench",
    ...BEAT_OPERATIONS,
    "close browser",
    "publish summary",
    "stop workbench",
    "stop server",
    "close AWC stub",
    "close aimock",
    `remove ${fixture.workspaceRoot}`,
  ])
  assert.deepEqual(fixture.stopped, [{ name: "workbench" }, { name: "server" }])
  assert.equal(result.threadId, "thread-unit-1")
  assert.equal(result.serverPort, 4100)
  assert.equal(result.workbenchPort, 4101)
  assert.equal(
    result.connectUrl,
    "http://127.0.0.1:4101/api/copilotkit/agent/default/connect",
  )
  assert.deepEqual(Object.keys(result.videoTimeline.scenes), Object.keys(BEAT_SCENES))
})

test("capture drives each app beat's action with the scenario's evidence", async () => {
  const fixture = orchestrationFixture()
  await captureDemo({
    repoRoot: "/repo",
    adapters: fixture.adapters,
    recordOnly: true,
    wallClock: () => CAPTURE_NOW,
  })
  const scenario = CAPTURE_SCENARIO
  const byName = Object.fromEntries(
    fixture.actions.map(([name, { signal, ...options }]) => {
      assert.ok(signal instanceof AbortSignal, name)
      return [name, options]
    }),
  )
  assert.deepEqual(Object.keys(byName), [
    "sendPlan",
    "showWeather",
    "showNavlog",
    "requestFiling",
    "allowOnce",
    "showMemory",
    "reloadAndRestore",
  ])
  assert.deepEqual(byName.sendPlan, {
    prompt: DEMO_PROMPT,
    todos: scenario.todos,
    tools: scenario.planTools,
    answer: scenario.planAnswerText,
  })
  assert.deepEqual(byName.showWeather, { verdict: "GO" })
  assert.deepEqual(byName.showNavlog, {
    distanceNm: 66,
    headingLabel: "MH 161°",
    airports: ["KSTP", "KRST"],
  })
  assert.deepEqual(byName.requestFiling, { prompt: DEMO_FILE_PROMPT })
  assert.deepEqual(byName.allowOnce, { turns: 2, reply: scenario.filedAnswerText })
  assert.deepEqual(byName.showMemory, { content: "N738ZU has long-range tanks: 50 gal usable." })
  assert.deepEqual(byName.reloadAndRestore, {
    workbenchUrl: "http://127.0.0.1:4101",
    threadId: "thread-unit-1",
    prompt: DEMO_PROMPT,
    turns: [
      {
        prompt: DEMO_PROMPT,
        tools: ["readDoc", "recall", "resolveDeparture", "computeNavlog", "remember"],
        answer: scenario.planAnswerText,
      },
      { prompt: DEMO_FILE_PROMPT, tools: ["fileFlightPlan"], answer: scenario.filedAnswerText },
    ],
    distanceNm: 66,
  })
})

test("capture starts the AWC stub on the scenario's clock, points only the server at it and stops it", async () => {
  const fixture = orchestrationFixture()
  const summary = await captureDemo({
    repoRoot: "/repo",
    parentEnv: { PATH: "/bin", B4_AWC_BASE_URL: "https://aviationweather.gov/api/data" },
    adapters: fixture.adapters,
    recordOnly: true,
    wallClock: () => CAPTURE_NOW,
  })
  // The stub ran on the clock the scenario (and so aimock's script) was built from.
  assert.equal(fixture.awcStub.now, CAPTURE_NOW)
  assert.equal(summary.evidence.scenarioNow, CAPTURE_NOW)
  assert.equal(summary.evidence.departureUtc, "2026-10-08T14:00:00.000Z")
  // Started after aimock and before the server; closed after the services, before aimock.
  const order = (name) => fixture.operations.indexOf(name)
  assert.ok(order("start aimock") < order("start AWC stub"))
  assert.ok(order("start AWC stub") < order("start B4.run server"))
  assert.ok(order("stop server") < order("close AWC stub"))
  assert.ok(order("close AWC stub") < order("close aimock"))
  const env = (service) =>
    fixture.childEnvironments.find((entry) => entry.service === service)?.env
  assert.equal(env("server").B4_AWC_BASE_URL, AWC_STUB_URL)
  // The parent's real AWC base never reaches either service.
  assert.equal(env("workbench").B4_AWC_BASE_URL, undefined)
  assert.deepEqual(summary.evidence.awcHits, fixture.awcStub.hits)
})

test("capture stops the AWC stub when a beat fails", async () => {
  const fixture = orchestrationFixture({ failAt: "approval" })
  await assert.rejects(
    captureDemo({
      repoRoot: "/repo",
      adapters: fixture.adapters,
      recordOnly: true,
      wallClock: () => CAPTURE_NOW,
    }),
    (error) => {
      assert.match(error.message, /^Beat 8 \(file\): approval card missing$/)
      assert.equal(error.cause?.message, "approval card missing")
      return true
    },
  )
  assert.deepEqual(fixture.operations.slice(-5), [
    "stop workbench",
    "stop server",
    "close AWC stub",
    "close aimock",
    `remove ${fixture.workspaceRoot}`,
  ])
})

test("capture fails the weather beat when the AWC stub missed an endpoint", async () => {
  const fixture = orchestrationFixture({
    awcHits: { airport: 2, metar: 1, taf: 1, windtemp: 0, gairmet: 1, airsigmet: 1 },
  })
  await assert.rejects(
    captureDemo({
      repoRoot: "/repo",
      adapters: fixture.adapters,
      recordOnly: true,
      wallClock: () => CAPTURE_NOW,
    }),
    /^Error: Beat 4 \(weather\): The AWC stub never served \/windtemp/,
  )
  assert.equal(fixture.operations.includes("show navlog"), false)
  assert.equal(fixture.operations.includes("close AWC stub"), true)
})

test("capture refuses to send a scenario that 1400Z has overtaken", async () => {
  const fixture = orchestrationFixture()
  // Built at 13:59:59Z; by the send, 1400Z has passed and resolves to tomorrow.
  const readings = [Date.UTC(2026, 9, 8, 13, 59, 59), Date.UTC(2026, 9, 8, 14, 0, 1)]
  await assert.rejects(
    captureDemo({
      repoRoot: "/repo",
      adapters: fixture.adapters,
      recordOnly: true,
      wallClock: () => readings.shift(),
    }),
    /^Error: Beat 2 \(ask\): The demo scenario is stale/,
  )
  assert.equal(fixture.operations.includes("send plan"), false)
})

test("capture stores raw test output only in ignored artifacts and stages normalized output", async () => {
  const fixture = orchestrationFixture()
  await captureDemo({
    repoRoot: "/repo",
    adapters: fixture.adapters,
    recordOnly: true,
  })

  const rawWrites = fixture.writes.filter(({ path }) => /test\.(stdout|stderr|result)/.test(path))
  assert.equal(rawWrites.length, 3)
  for (const write of rawWrites) {
    assert.match(write.path, /^\/repo\/docs\/brand\/demo\/artifacts\//)
  }
  assert.equal(
    fixture.writes.some(({ path }) => path.includes("raw-recordings") && path.endsWith(".log")),
    false,
  )
})

test("capture finally closes owned resources and removes only its exact mkdtemp workspace", async () => {
  const fixture = orchestrationFixture({ failAt: "scenario" })
  await assert.rejects(
    captureDemo({
      repoRoot: "/repo",
      adapters: fixture.adapters,
      recordOnly: true,
    }),
    /scenario failed/,
  )
  assert.deepEqual(fixture.stopped, [{ name: "workbench" }, { name: "server" }])
  assert.deepEqual(fixture.operations.slice(-6), [
    "close browser",
    "stop workbench",
    "stop server",
    "close AWC stub",
    "close aimock",
    `remove ${fixture.workspaceRoot}`,
  ])
  assert.equal(
    fixture.operations.some(
      (operation) => operation.includes("/tmp") && operation !== `remove ${fixture.workspaceRoot}`,
    ),
    false,
  )
})

test("operational environment copies only the documented local-toolchain allowlist", () => {
  assert.deepEqual(
    sanitizeOperationalEnvironment({
      PATH: "/toolchain/bin",
      HOME: "/home/test",
      LANG: "en_US.UTF-8",
      LC_ALL: "C.UTF-8",
      LC_CTYPE: "C.UTF-8",
      TMPDIR: "/tmp/unit",
      TMP: "/tmp",
      TEMP: "/var/tmp",
      CI: "1",
      PNPM_HOME: "/cache/pnpm",
      COREPACK_HOME: "/cache/corepack",
      XDG_CACHE_HOME: "/cache/xdg",
      npm_config_cache: "/cache/npm",
      npm_config_store_dir: "/cache/pnpm-store",
      npm_config_userconfig: "/home/test/.npmrc",
      GITHUB_TOKEN: "github-secret",
      DATABASE_URL: "postgres://secret",
      CUSTOM_DEPLOY_SECRET: "custom-secret",
      OPENAI_API_KEY: "provider-secret",
    }),
    {
      PATH: "/toolchain/bin",
      HOME: "/home/test",
      LANG: "en_US.UTF-8",
      LC_ALL: "C.UTF-8",
      LC_CTYPE: "C.UTF-8",
      TMPDIR: "/tmp/unit",
      TMP: "/tmp",
      TEMP: "/var/tmp",
      CI: "1",
      PNPM_HOME: "/cache/pnpm",
      COREPACK_HOME: "/cache/corepack",
      XDG_CACHE_HOME: "/cache/xdg",
      npm_config_cache: "/cache/npm",
      npm_config_store_dir: "/cache/pnpm-store",
      npm_config_userconfig: "/home/test/.npmrc",
    },
  )
})

test("child environment allowlists operations before applying exact server overrides", () => {
  const environment = buildChildEnvironment(
    {
      PATH: "/toolchain/bin",
      HOME: "/home/test",
      LANG: "en_US.UTF-8",
      LC_ALL: "C.UTF-8",
      TMPDIR: "/tmp/unit",
      npm_config_cache: "/cache/npm",
      PNPM_HOME: "/cache/pnpm",
      GITHUB_TOKEN: "github-secret",
      DATABASE_URL: "postgres://secret",
      CUSTOM_DEPLOY_SECRET: "custom-secret",
      OPENAI_API_KEY: "openai-parent",
      OPENAI_BASE_URL: "https://api.openai.com/v1",
      ANTHROPIC_API_KEY: "anthropic-parent",
      ANTHROPIC_BASE_URL: "https://api.anthropic.com",
      GOOGLE_API_KEY: "google-parent",
      GOOGLE_GENERATIVE_AI_BASE_URL: "https://google.example",
      AZURE_OPENAI_API_KEY: "azure-parent",
      AZURE_OPENAI_ENDPOINT: "https://azure.example",
      AWS_ACCESS_KEY_ID: "aws-parent",
      AWS_SECRET_ACCESS_KEY: "aws-secret",
      AWS_SESSION_TOKEN: "aws-token",
      AWS_BEDROCK_ENDPOINT: "https://bedrock.example",
      LANGCHAIN_TRACING_V2: "true",
      LANGSMITH_TRACING: "true",
    },
    "http://127.0.0.1:4040/v1",
  )

  for (const key of ["PATH", "HOME", "LANG", "LC_ALL", "TMPDIR", "npm_config_cache", "PNPM_HOME"]) {
    assert.ok(key in environment, `${key} must be preserved`)
  }
  assert.deepEqual(
    Object.fromEntries(
      ["OPENAI_BASE_URL", "OPENAI_API_KEY", "COPILOTKIT_TELEMETRY_DISABLED", "DO_NOT_TRACK"].map(
        (key) => [key, environment[key]],
      ),
    ),
    {
      OPENAI_BASE_URL: "http://127.0.0.1:4040/v1",
      OPENAI_API_KEY: "test-not-used",
      COPILOTKIT_TELEMETRY_DISABLED: "true",
      DO_NOT_TRACK: "1",
    },
  )
  assert.equal(environment.npm_config_package, "@b4run/cli")
  for (const key of [
    "GITHUB_TOKEN",
    "DATABASE_URL",
    "CUSTOM_DEPLOY_SECRET",
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_BASE_URL",
    "GOOGLE_API_KEY",
    "GOOGLE_GENERATIVE_AI_BASE_URL",
    "AZURE_OPENAI_API_KEY",
    "AZURE_OPENAI_ENDPOINT",
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
    "AWS_SESSION_TOKEN",
    "AWS_BEDROCK_ENDPOINT",
    "LANGCHAIN_TRACING_V2",
    "LANGSMITH_TRACING",
  ]) {
    assert.equal(environment[key], undefined, `${key} must be stripped`)
  }
})

test("capture gives both services sanitized environments and only B4.run receives model overrides", async () => {
  const fixture = orchestrationFixture()
  await captureDemo({
    repoRoot: "/repo",
    parentEnv: {
      PATH: "/toolchain/bin",
      npm_config_userconfig: "/home/test/.npmrc",
      GITHUB_TOKEN: "parent-github",
      DATABASE_URL: "postgres://parent-secret",
      CUSTOM_DEPLOY_SECRET: "parent-custom",
      OPENAI_API_KEY: "parent-openai",
      ANTHROPIC_API_KEY: "parent-anthropic",
      GOOGLE_API_KEY: "parent-google",
      AZURE_OPENAI_API_KEY: "parent-azure",
      AWS_SECRET_ACCESS_KEY: "parent-aws",
    },
    adapters: fixture.adapters,
    recordOnly: true,
  })

  const serverEnvironment = fixture.childEnvironments.find(
    ({ service }) => service === "server",
  )?.env
  const workbenchEnvironment = fixture.childEnvironments.find(
    ({ service }) => service === "workbench",
  )?.env
  assert.deepEqual(
    Object.fromEntries(
      ["OPENAI_BASE_URL", "OPENAI_API_KEY", "COPILOTKIT_TELEMETRY_DISABLED", "DO_NOT_TRACK"].map(
        (key) => [key, serverEnvironment?.[key]],
      ),
    ),
    {
      OPENAI_BASE_URL: "http://127.0.0.1:4040/v1",
      OPENAI_API_KEY: "test-not-used",
      COPILOTKIT_TELEMETRY_DISABLED: "true",
      DO_NOT_TRACK: "1",
    },
  )
  assert.equal(workbenchEnvironment?.B4_SERVER_URL, "http://127.0.0.1:4100")
  assert.equal(workbenchEnvironment?.NEXT_TELEMETRY_DISABLED, "1")
  assert.equal(serverEnvironment?.npm_config_package, "@b4run/cli")
  assert.equal(workbenchEnvironment?.OPENAI_API_KEY, undefined)
  for (const environment of [serverEnvironment, workbenchEnvironment]) {
    assert.equal(environment?.PATH, "/toolchain/bin")
    assert.equal(environment?.npm_config_userconfig, "/home/test/.npmrc")
    for (const key of [
      "GITHUB_TOKEN",
      "DATABASE_URL",
      "CUSTOM_DEPLOY_SECRET",
      "ANTHROPIC_API_KEY",
      "GOOGLE_API_KEY",
      "AZURE_OPENAI_API_KEY",
      "AWS_SECRET_ACCESS_KEY",
    ]) {
      assert.equal(environment?.[key], undefined)
    }
  }
})

test("child environment points the weather tools at a loopback AWC base only when given one", () => {
  const parent = { PATH: "/bin", B4_AWC_BASE_URL: "https://aviationweather.gov/api/data" }
  const withStub = buildChildEnvironment(parent, "http://127.0.0.1:4040/v1", {
    awcBaseUrl: "http://127.0.0.1:4050",
  })
  assert.equal(withStub.B4_AWC_BASE_URL, "http://127.0.0.1:4050")
  // The parent's own AWC base is never inherited.
  assert.equal(buildChildEnvironment(parent, "http://127.0.0.1:4040/v1").B4_AWC_BASE_URL, undefined)
  for (const unsafe of [
    "https://aviationweather.gov/api/data",
    "http://10.0.0.5:4050",
    "http://user:pass@127.0.0.1:4050",
  ]) {
    assert.throws(
      () => buildChildEnvironment(parent, "http://127.0.0.1:4040/v1", { awcBaseUrl: unsafe }),
      /AWC base URL must be a loopback HTTP\(S\) URL/,
    )
  }
  assert.equal(assertLoopbackAwcBaseUrl("http://[::1]:4050").hostname, "[::1]")
})

test("model base URL accepts loopback HTTP(S) and rejects public or unsafe URLs", () => {
  assert.equal(
    assertLoopbackModelBaseUrl("http://127.0.0.1:4040/v1").href,
    "http://127.0.0.1:4040/v1",
  )
  assert.equal(assertLoopbackModelBaseUrl("https://[::1]:4040/v1").hostname, "[::1]")
  for (const unsafe of [
    "https://api.openai.com/v1",
    "http://192.168.1.20:4040/v1",
    "file:///tmp/mock",
    "not a URL",
  ]) {
    assert.throws(() => assertLoopbackModelBaseUrl(unsafe), /loopback HTTP\(S\)/)
  }
})

test("available-port helper asks node:net for an ephemeral loopback port", async () => {
  const calls = []
  const fakeServer = new EventEmitter()
  fakeServer.unref = () => calls.push("unref")
  fakeServer.address = () => ({
    address: "127.0.0.1",
    family: "IPv4",
    port: 45678,
  })
  fakeServer.listen = (options, callback) => {
    calls.push(["listen", options])
    callback()
  }
  fakeServer.close = (callback) => {
    calls.push("close")
    callback()
  }

  assert.equal(await getAvailableLoopbackPort({ createServer: () => fakeServer }), 45678)
  assert.deepEqual(calls, [
    ["listen", { host: "127.0.0.1", port: 0, exclusive: true }],
    "unref",
    "close",
  ])
})

test("assigned-port startup retries only EADDRINUSE with fresh distinct ports", async () => {
  const assigned = [4100, 4101, 4102]
  const starts = []
  const result = await startWithAssignedPort({
    service: "B4.run server",
    excludedPorts: new Set([3002, 3010]),
    getPort: async () => assigned.shift(),
    start: async (port) => {
      starts.push(port)
      if (starts.length < 3) throw Object.assign(new Error("address busy"), { code: "EADDRINUSE" })
      return { child: { name: "server" }, port }
    },
  })
  assert.deepEqual(starts, [4100, 4101, 4102])
  assert.equal(result.port, 4102)
})

test("assigned-port startup never retries other errors or more than three bind races", async () => {
  let calls = 0
  await assert.rejects(
    startWithAssignedPort({
      service: "Workbench",
      excludedPorts: new Set([3002, 3010]),
      getPort: async () => 4200 + calls,
      start: async () => {
        calls += 1
        throw Object.assign(new Error("boom"), { code: "ECONNREFUSED" })
      },
    }),
    /boom/,
  )
  assert.equal(calls, 1)

  calls = 0
  await assert.rejects(
    startWithAssignedPort({
      service: "Workbench",
      excludedPorts: new Set([3002, 3010]),
      getPort: async () => 4300 + calls,
      start: async () => {
        calls += 1
        throw Object.assign(new Error("address busy"), { code: "EADDRINUSE" })
      },
    }),
    /after 3 EADDRINUSE attempts/,
  )
  assert.equal(calls, 3)
})

test("capture CLI accepts pnpm's forwarded separator before --record-only", () => {
  assert.deepEqual(parseCaptureArguments(["--", "--record-only"]), {
    recordOnly: true,
  })
  assert.throws(() => parseCaptureArguments(["--", "--unexpected"]), /Unknown capture argument/)
})

test("toolchain validation accepts the repository Node floor and records actual patches", () => {
  assert.deepEqual(validateToolchainVersions({ node: "v24.0.0", pnpm: "10.33.0" }), {
    node: "v24.0.0",
    pnpm: "10.33.0",
  })
  assert.deepEqual(validateToolchainVersions({ node: "v25.4.1", pnpm: "10.33.0" }), {
    node: "v25.4.1",
    pnpm: "10.33.0",
  })
  assert.throws(
    () => validateToolchainVersions({ node: "v23.11.0", pnpm: "10.33.0" }),
    /Node >=24\.0\.0/,
  )
  assert.throws(
    () => validateToolchainVersions({ node: "v24.19.0", pnpm: "10.32.0" }),
    /pnpm 10\.33\.0/,
  )
})

test("run ids accept focused safe names and reject traversal", () => {
  assert.equal(validateRunId("run-2026_09_01"), "run-2026_09_01")
  for (const unsafe of ["", ".", "..", "../escape", "nested/run", "run.id"])
    assert.throws(() => validateRunId(unsafe), /run id/)
})

test("generated npm test command enables the real runner's verbose named-test output", () => {
  assert.deepEqual(generatedTestCommand(), {
    command: "npm",
    args: ["test", "--", "--", "--reporter=verbose"],
  })
})

test("internal scaffold installation uses its pnpm workspace so Workbench resolves local packages", () => {
  assert.deepEqual(generatedInstallCommand(), {
    command: "pnpm",
    args: ["install"],
  })
})

/** The sidenav's thread list, a `nav` landmark that is always on screen. */
function threadList(calls) {
  return {
    async waitFor(waitOptions) {
      calls.push(["thread list", waitOptions])
    },
  }
}

/**
 * The Workbench has no thread-list toggle any more: a fake page that is asked
 * for one fails the test instead of answering.
 */
function refuseThreadsToggle(role, options) {
  if (role === "button" && options.name === "Threads") {
    throw new Error("the journey looked for a Threads toggle the sidenav no longer has")
  }
}

/** A Workbench page with the sidenav's thread list and the composer. */
function composerPage(calls) {
  return {
    getByRole(role, options) {
      refuseThreadsToggle(role, options)
      if (role === "navigation" && options.name === "Conversations") return threadList(calls)
      if (role === "button" && options.name === "New conversation") {
        return {
          async scrollIntoViewIfNeeded() {
            calls.push("scroll active row")
          },
          async waitFor(waitOptions) {
            calls.push(["active row", waitOptions])
          },
        }
      }
      if (role === "textbox" && options.name === "Message") {
        return {
          async fill(value) {
            calls.push(["fill", value])
          },
        }
      }
      throw new Error(`unexpected locator: ${role} ${options.name}`)
    },
  }
}

test("Workbench capture waits for the active rail row before filling the keyed composer", async () => {
  const calls = []
  await fillActiveWorkbenchComposer(composerPage(calls), DEMO_PROMPT)
  // The row is in the always-visible sidenav: wait for the list, scroll and
  // wait for the row, fill. Nothing is opened or closed.
  assert.deepEqual(calls, [
    ["thread list", { state: "visible", timeout: 60_000 }],
    "scroll active row",
    ["active row", { state: "visible", timeout: 60_000 }],
    ["fill", DEMO_PROMPT],
  ])
})

test("Workbench capture fails on a missing Conversations list instead of looking for a toggle", async () => {
  const calls = []
  const page = composerPage(calls)
  const missing = {
    getByRole(role, options) {
      if (role === "navigation" && options.name === "Conversations") {
        return {
          async waitFor() {
            throw new Error("Timeout 60000ms exceeded waiting for the Conversations list")
          },
        }
      }
      return page.getByRole(role, options)
    },
  }
  await assert.rejects(fillActiveWorkbenchComposer(missing, DEMO_PROMPT), /Conversations list/)
  assert.deepEqual(calls, [])
})

test("Workbench capture arms and verifies CopilotKit runtime readiness before interaction", async () => {
  const calls = []
  let responsePredicate
  const response = {
    ok: () => true,
    request: () => ({ method: () => "GET" }),
    url: () => "http://127.0.0.1:4101/api/copilotkit/info",
  }
  const page = {
    waitForResponse(predicate, options) {
      responsePredicate = predicate
      calls.push(["arm response", options])
      return Promise.resolve(response)
    },
    async goto(url, options) {
      calls.push(["goto", url, options])
    },
  }

  await openReadyWorkbench(page, "http://127.0.0.1:4101")
  assert.equal(responsePredicate(response), true)
  assert.deepEqual(calls, [
    ["arm response", { timeout: 60_000 }],
    ["goto", "http://127.0.0.1:4101", { waitUntil: "domcontentloaded" }],
  ])
})

test("failed Workbench navigation handles its later readiness rejection and closes once", async () => {
  const fixture = orchestrationFixture()
  const originalOpen = fixture.adapters.browser.open
  const navigationError = new Error("Workbench navigation failed")
  const readinessError = new Error("readiness waiter closed later")
  const unhandled = []
  let rejectReadiness
  let closeCount = 0
  const onUnhandled = (error) => unhandled.push(error)
  process.on("unhandledRejection", onUnhandled)
  try {
    fixture.adapters.browser.open = async (options) => {
      const session = await originalOpen(options)
      session.prepareWorkbench = ({ url }) =>
        openReadyWorkbench(
          {
            waitForResponse() {
              return new Promise((_, reject) => {
                rejectReadiness = reject
              })
            },
            async goto() {
              throw navigationError
            },
          },
          url,
        )
      session.close = async () => {
        closeCount += 1
        fixture.operations.push("close browser")
      }
      return session
    }

    await assert.rejects(
      captureDemo({
        repoRoot: "/repo",
        adapters: fixture.adapters,
        recordOnly: true,
        runIdFactory: () => "run-navigation-waiter-failure",
      }),
      (error) => error === navigationError,
    )
    rejectReadiness(readinessError)
    await new Promise((resolve) => setImmediate(resolve))

    assert.deepEqual(unhandled, [])
    assert.equal(closeCount, 1)
    assert.equal(
      fixture.operations.indexOf("close browser") < fixture.operations.indexOf("stop workbench"),
      true,
    )
  } finally {
    process.off("unhandledRejection", onUnhandled)
  }
})

test("Workbench completion waits for the turn to settle, Stop to leave and the real composer to return", async () => {
  const calls = []
  const page = {
    getByRole(role, options) {
      if (role === "main") return recordingLocator(calls, "main")
      if (role === "button" && options.name === "Stop") {
        return {
          async waitFor(waitOptions) {
            calls.push(["stop", waitOptions])
          },
        }
      }
      if (role === "button" && options.name === "Send") {
        return {
          async waitFor(waitOptions) {
            calls.push(["send", waitOptions])
          },
        }
      }
      if (role === "textbox" && options.name === "Message") {
        return {
          async fill(value, fillOptions) {
            calls.push(["composer", value, fillOptions])
          },
        }
      }
      throw new Error(`unexpected role: ${role}`)
    },
  }

  await waitForWorkbenchRunCompletion(page)
  assert.deepEqual(calls, [
    // The run's own turn settling comes first: Stop and Send are one button,
    // so a wait that started before the run showed Stop would pass at once.
    [
      "waitFor",
      'main > section.b4-turn:not(.b4-step__children *):is([data-state="done"], [data-state="failed"], [data-state="stopped"]) .last',
      "visible",
    ],
    ["stop", { state: "hidden", timeout: 120_000 }],
    ["send", { state: "visible", timeout: 120_000 }],
    ["composer", "", { timeout: 120_000 }],
  ])
})

/**
 * A fake locator chain: every step it takes is recorded in `calls` under the
 * chain's description, so a test can assert what was located and in what
 * order. `answers` decides counts and attributes, and sees each click.
 */
function recordingLocator(calls, desc, answers = {}) {
  const child = (suffix) => recordingLocator(calls, `${desc} ${suffix}`, answers)
  return {
    locator: (selector) => child(`> ${selector}`),
    getByText: (text, options) =>
      child(`> text=${JSON.stringify(text)}${options?.exact ? " (exact)" : ""}`),
    first: () => child(".first"),
    last: () => child(".last"),
    nth: (index) => child(`.nth(${index})`),
    async waitFor(waitOptions) {
      calls.push(["waitFor", desc, waitOptions.state])
    },
    async count() {
      calls.push(["count", desc])
      return answers.count?.(desc) ?? 1
    },
    async getAttribute(name) {
      calls.push(["attribute", desc, name])
      return answers.attribute?.(desc, name) ?? null
    },
    async click() {
      calls.push(["click", desc])
      answers.click?.(desc)
    },
  }
}

/** A turn summary that starts folded and opens on its first click, like a restored turn's. */
function foldedSummary() {
  let expanded = false
  return {
    attribute: (desc, name) =>
      name === "aria-expanded" && desc.includes("b4-turn__summary") ? String(expanded) : null,
    click: (desc) => {
      if (desc.includes("b4-turn__summary")) expanded = true
    },
  }
}

const RESTORE_ORIGIN = "http://127.0.0.1:4101"
const CONNECT_URL = `${RESTORE_ORIGIN}/api/copilotkit/agent/default/connect`

function connectResponse({
  url = CONNECT_URL,
  method = "POST",
  body = JSON.stringify({ threadId: "thread-unit-1", runId: "r", messages: [] }),
  ok = true,
} = {}) {
  return {
    ok: () => ok,
    status: () => (ok ? 200 : 500),
    request: () => ({ method: () => method, postData: () => body }),
    url: () => url,
  }
}

/** A Workbench page for the restore: the sidenav's list, the chat header, the transcript. */
function restorePage(calls, { answers = {}, response = connectResponse() } = {}) {
  const page = {
    predicate: undefined,
    waitForResponse(predicate, options) {
      page.predicate = predicate
      calls.push(["arm connect", options])
      return Promise.resolve(response)
    },
    async reload(options) {
      calls.push(["reload", options])
    },
    getByRole(role, options) {
      refuseThreadsToggle(role, options)
      if (role === "main") return recordingLocator(calls, "main", answers)
      if (role === "navigation" && options.name === "Conversations") return threadList(calls)
      if (role === "heading") {
        return {
          async waitFor(waitOptions) {
            calls.push(["heading", options, waitOptions.state])
          },
        }
      }
      if (role === "button" && options.name === DEMO_PROMPT) {
        return {
          async scrollIntoViewIfNeeded() {
            calls.push("scroll row")
          },
          async waitFor(waitOptions) {
            calls.push(["row", waitOptions])
          },
          async click() {
            calls.push("click row")
          },
        }
      }
      throw new Error(`unexpected role: ${role}`)
    },
  }
  return page
}

const RESTORE_OPTIONS = {
  workbenchUrl: RESTORE_ORIGIN,
  threadId: "thread-unit-1",
  prompt: DEMO_PROMPT,
  tools: ["computeNavlog"],
  answer: EXPECTED_ANSWER,
}

const ROOT_TURN = "section.b4-turn:not(.b4-step__children *)"
const SETTLED_ROOT_TURN = `${ROOT_TURN}:is([data-state="done"], [data-state="failed"], [data-state="stopped"])`
const TURN_SUMMARY = `main > ${SETTLED_ROOT_TURN} .last > :scope > button.b4-turn__summary`
const ROOT_TOOL_STEPS = `main > ${SETTLED_ROOT_TURN} .last > :scope > ol.b4-turn__steps > li.b4-step[data-kind="tool"]`

test("restoration connects the thread, then proves the restored turn, its steps and the answer", async () => {
  const calls = []
  const page = restorePage(calls, { answers: foldedSummary() })

  const result = await restoreWorkbenchThread(page, RESTORE_OPTIONS)

  assert.equal(result.connectUrl, CONNECT_URL)
  // Selecting the thread: reload, wait for the sidenav's list, click the row,
  // then the chat header's title (an h2) is the evidence — the row can detach
  // when the workbench remounts.
  assert.deepEqual(calls.slice(0, 7), [
    ["arm connect", { timeout: 120_000 }],
    ["reload", { waitUntil: "domcontentloaded" }],
    ["thread list", { state: "visible", timeout: 60_000 }],
    "scroll row",
    ["row", { state: "visible", timeout: 60_000 }],
    "click row",
    ["heading", { level: 2, name: DEMO_PROMPT, exact: true }, "visible"],
  ])
  assert.deepEqual(calls.slice(7), [
    ["waitFor", `main > text=${JSON.stringify(DEMO_PROMPT)} (exact) .last`, "visible"],
    ["waitFor", `main > ${SETTLED_ROOT_TURN} .first`, "visible"],
    ["count", `main > ${ROOT_TURN}`],
    ["waitFor", `main > ${SETTLED_ROOT_TURN} .last`, "visible"],
    ["attribute", TURN_SUMMARY, "aria-expanded"],
    ["click", TURN_SUMMARY],
    ["attribute", TURN_SUMMARY, "aria-expanded"],
    ["waitFor", `${ROOT_TOOL_STEPS} .first`, "visible"],
    ["count", ROOT_TOOL_STEPS],
    ["waitFor", `main > text=${JSON.stringify(EXPECTED_ANSWER)} (exact) .last`, "visible"],
  ])
})

test("frame surface sends DOM calls to the Workbench frame and network waits to the page", async () => {
  const calls = []
  const frame = {
    getByRole: (...args) => {
      calls.push(["frame.getByRole", ...args])
      return "role"
    },
    locator: (...args) => {
      calls.push(["frame.locator", ...args])
      return "locator"
    },
    evaluate: async (...args) => {
      calls.push(["frame.evaluate", ...args])
      return "value"
    },
    waitForTimeout: async (ms) => {
      calls.push(["frame.waitForTimeout", ms])
    },
    goto: async (url, options) => {
      calls.push(["frame.goto", url, options])
      return { ok: () => true }
    },
    url: () => "http://127.0.0.1:4101/",
  }
  const page = {
    waitForResponse: async (...args) => {
      calls.push(["page.waitForResponse", ...args])
      return "response"
    },
  }
  const surface = frameSurface(page, frame)

  assert.equal(surface.getByRole("button", { name: "Send" }), "role")
  assert.equal(surface.locator("main"), "locator")
  assert.equal(await surface.evaluate(() => 1), "value")
  await surface.waitForTimeout(5)
  assert.equal(await surface.waitForResponse(() => true), "response")
  await surface.goto("http://127.0.0.1:4101/", { waitUntil: "domcontentloaded" })
  await surface.reload({ waitUntil: "domcontentloaded" })

  assert.deepEqual(
    calls.map(([name]) => name),
    [
      "frame.getByRole",
      "frame.locator",
      "frame.evaluate",
      "frame.waitForTimeout",
      "page.waitForResponse",
      "frame.goto",
      "frame.goto",
    ],
  )
  assert.deepEqual(calls.at(-1), [
    "frame.goto",
    "http://127.0.0.1:4101/",
    { waitUntil: "domcontentloaded" },
  ])
})

test("frame surface wraps a refused framing navigation", async () => {
  const blocked = new Error("net::ERR_BLOCKED_BY_RESPONSE at http://127.0.0.1:4101/")
  const frame = {
    goto: async () => {
      throw blocked
    },
    url: () => "about:blank",
  }
  const surface = frameSurface({ waitForResponse: async () => undefined }, frame)
  await assert.rejects(surface.goto("http://127.0.0.1:4101/"), (error) => {
    assert.equal(
      error.message,
      "The Workbench did not load inside the director frame (net::ERR_BLOCKED_BY_RESPONSE at http://127.0.0.1:4101/)",
    )
    assert.equal(error.cause, blocked)
    return true
  })
})

test("frame surface goto accepts a null response, but reload treats it as no reload", async () => {
  const calls = []
  const frame = {
    goto: async (url, options) => {
      calls.push([url, options])
      return null
    },
    url: () => "http://127.0.0.1:4101/#thread",
  }
  const surface = frameSurface({ waitForResponse: async () => undefined }, frame)
  assert.equal(await surface.goto("http://127.0.0.1:4101/"), null)
  await assert.rejects(
    surface.reload({ waitUntil: "domcontentloaded" }),
    /^Error: The Workbench frame did not reload \(same-document navigation\)$/,
  )
  assert.deepEqual(calls.at(-1), [
    "http://127.0.0.1:4101/#thread",
    { waitUntil: "domcontentloaded" },
  ])
})

test("frame surface fails when the Workbench refuses to load in the frame", async () => {
  const frame = {
    goto: async () => null,
    url: () => "chrome-error://chromewebdata/",
  }
  const surface = frameSurface({ waitForResponse: async () => undefined }, frame)
  await assert.rejects(
    surface.goto("http://127.0.0.1:4101/"),
    /The Workbench did not load inside the director frame \(chrome-error:\/\/chromewebdata\/\)/,
  )
})

test("restoration matches only this Workbench's connect POST for this thread", async () => {
  const calls = []
  const page = restorePage(calls, { answers: foldedSummary() })
  await restoreWorkbenchThread(page, RESTORE_OPTIONS)
  const { predicate } = page
  assert.equal(predicate(connectResponse()), true)
  assert.equal(predicate(connectResponse({ method: "GET" })), false)
  assert.equal(
    predicate(connectResponse({ url: "http://public.example/api/copilotkit/agent/default/connect" })),
    false,
  )
  assert.equal(
    predicate(connectResponse({ url: `${RESTORE_ORIGIN}/api/copilotkit/agent/default/run` })),
    false,
  )
  assert.equal(
    predicate(connectResponse({ body: JSON.stringify({ threadId: "thread-other" }) })),
    false,
  )
  assert.equal(predicate(connectResponse({ body: "{not json" })), false)
  assert.equal(predicate(connectResponse({ body: null })), false)
})

test("restoration fails on a failed connect", async () => {
  const calls = []
  const page = restorePage(calls, {
    answers: foldedSummary(),
    response: connectResponse({ ok: false }),
  })
  await assert.rejects(
    restoreWorkbenchThread(page, RESTORE_OPTIONS),
    /Thread restoration failed with HTTP 500/,
  )
})

test("restoration fails when the thread renders more than one turn", async () => {
  const calls = []
  const page = restorePage(calls, {
    answers: { ...foldedSummary(), count: (desc) => (desc === `main > ${ROOT_TURN}` ? 2 : 1) },
  })
  await assert.rejects(
    restoreWorkbenchThread(page, RESTORE_OPTIONS),
    /rendered 2 turns, expected exactly 1/,
  )
})

test("restoration fails when the restored turn's tool steps do not match the run", async () => {
  const calls = []
  const page = restorePage(calls, {
    answers: { ...foldedSummary(), count: (desc) => (desc === ROOT_TOOL_STEPS ? 2 : 1) },
  })
  await assert.rejects(
    restoreWorkbenchThread(page, RESTORE_OPTIONS),
    /rendered 2 tool steps, expected 1 \(computeNavlog\)/,
  )
})

test("restoration fails when the restored turn's summary will not open", async () => {
  const calls = []
  const page = restorePage(calls, {
    answers: { attribute: (_desc, name) => (name === "aria-expanded" ? "false" : null) },
  })
  await assert.rejects(
    restoreWorkbenchThread(page, RESTORE_OPTIONS),
    /summary did not expand/,
  )
})

/** Turn summaries that each start folded and open on their own first click. */
function foldedSummaries() {
  const expanded = new Set()
  return {
    attribute: (desc, name) =>
      name === "aria-expanded" && desc.includes("b4-turn__summary")
        ? String(expanded.has(desc))
        : null,
    click: (desc) => {
      if (desc.includes("b4-turn__summary")) expanded.add(desc)
    },
  }
}

const FILED_ANSWER = CAPTURE_SCENARIO.filedAnswerText
const TWO_TURN_OPTIONS = {
  workbenchUrl: RESTORE_ORIGIN,
  threadId: "thread-unit-1",
  prompt: DEMO_PROMPT,
  turns: [
    { prompt: DEMO_PROMPT, tools: ["recall", "computeNavlog"], answer: EXPECTED_ANSWER },
    { prompt: DEMO_FILE_PROMPT, tools: ["fileFlightPlan"], answer: FILED_ANSWER },
  ],
}
const turnAt = (index) => `main > ${SETTLED_ROOT_TURN} .nth(${index})`
const stepsAt = (index) =>
  `${turnAt(index)} > :scope > ol.b4-turn__steps > li.b4-step[data-kind="tool"]`
const twoTurnCounts =
  ({ turns = 2, steps = [2, 1] } = {}) =>
  (desc) => {
    if (desc === `main > ${ROOT_TURN}`) return turns
    const index = [0, 1].find((at) => desc === stepsAt(at))
    return index === undefined ? 1 : steps[index]
  }

test("two-turn restoration proves both prompts, exactly two turns, each turn's steps and answer", async () => {
  const calls = []
  const page = restorePage(calls, { answers: { ...foldedSummaries(), count: twoTurnCounts() } })

  await restoreWorkbenchThread(page, TWO_TURN_OPTIONS)

  // The chat header's title is still the first message: the thread's title.
  assert.deepEqual(calls[6], ["heading", { level: 2, name: DEMO_PROMPT, exact: true }, "visible"])
  const summary = (index) => `${turnAt(index)} > :scope > button.b4-turn__summary`
  assert.deepEqual(calls.slice(7), [
    ["waitFor", `main > text=${JSON.stringify(DEMO_PROMPT)} (exact) .last`, "visible"],
    ["waitFor", `main > text=${JSON.stringify(DEMO_FILE_PROMPT)} (exact) .last`, "visible"],
    // The second settled turn, then no turn beyond it.
    ["waitFor", turnAt(1), "visible"],
    ["count", `main > ${ROOT_TURN}`],
    // Turn 1: opened, its own two tool steps, the planning answer.
    ["waitFor", turnAt(0), "visible"],
    ["attribute", summary(0), "aria-expanded"],
    ["click", summary(0)],
    ["attribute", summary(0), "aria-expanded"],
    ["waitFor", `${stepsAt(0)} .first`, "visible"],
    ["count", stepsAt(0)],
    ["waitFor", `main > text=${JSON.stringify(EXPECTED_ANSWER)} (exact) .last`, "visible"],
    // Turn 2: opened, the one gated tool step, the filed reply.
    ["waitFor", turnAt(1), "visible"],
    ["attribute", summary(1), "aria-expanded"],
    ["click", summary(1)],
    ["attribute", summary(1), "aria-expanded"],
    ["waitFor", `${stepsAt(1)} .first`, "visible"],
    ["count", stepsAt(1)],
    ["waitFor", `main > text=${JSON.stringify(FILED_ANSWER)} (exact) .last`, "visible"],
  ])
})

test("two-turn restoration fails on a missing turn or a turn's wrong steps", async () => {
  await assert.rejects(
    restoreWorkbenchThread(
      restorePage([], { answers: { ...foldedSummaries(), count: twoTurnCounts({ turns: 1 }) } }),
      TWO_TURN_OPTIONS,
    ),
    /rendered 1 turns, expected exactly 2/,
  )
  await assert.rejects(
    restoreWorkbenchThread(
      restorePage([], { answers: { ...foldedSummaries(), count: twoTurnCounts({ turns: 3 }) } }),
      TWO_TURN_OPTIONS,
    ),
    /rendered 3 turns, expected exactly 2/,
  )
  await assert.rejects(
    restoreWorkbenchThread(
      restorePage([], {
        answers: { ...foldedSummaries(), count: twoTurnCounts({ steps: [2, 0] }) },
      }),
      TWO_TURN_OPTIONS,
    ),
    /Restored turn 2 rendered 0 tool steps, expected 1 \(fileFlightPlan\)/,
  )
})

test("completion with a turn count waits for that many settled turns and no more", async () => {
  const calls = []
  let turns = 2
  const page = {
    getByRole(role) {
      if (role === "main") return recordingLocator(calls, "main", { count: () => turns })
      return {
        async waitFor(waitOptions) {
          calls.push([role, waitOptions.state])
        },
        async fill(value) {
          calls.push(["fill", value])
        },
      }
    },
  }
  await waitForWorkbenchRunCompletion(page, { turns: 2 })
  // Not `.last()`: in a thread with a settled turn 1, the last settled turn is
  // visible before turn 2 has rendered.
  assert.deepEqual(calls.slice(0, 2), [
    ["waitFor", turnAt(1), "visible"],
    ["count", `main > ${ROOT_TURN}`],
  ])
  turns = 3
  await assert.rejects(
    waitForWorkbenchRunCompletion(page, { turns: 2 }),
    /rendered 3 turns once the run settled, expected 2/,
  )
})

/** A Workbench page whose transcript holds one approval card with `buttons`. */
function approvalPage(calls, { buttons, cards = 1 }) {
  const card = {
    async waitFor(waitOptions) {
      calls.push(["card", waitOptions.state])
    },
    async count() {
      return cards
    },
    getByRole(role, options) {
      assert.equal(role, "button")
      assert.equal(options.exact, true)
      return {
        async count() {
          return buttons.filter((name) => name === options.name).length
        },
        async click() {
          calls.push(["click", options.name])
        },
      }
    },
    async evaluate() {
      calls.push("scroll card")
    },
  }
  return {
    async evaluate() {
      calls.push("settle viewport")
    },
    getByRole(role) {
      if (role !== "main") throw new Error(`unexpected role: ${role}`)
      return {
        locator(selector) {
          assert.equal(selector, '.b4-approval[role="alert"]')
          return card
        },
      }
    },
  }
}

test("approval evidence: Allow once and Deny, no Always allow, scrolled into view", async () => {
  const calls = []
  await awaitApprovalCard(approvalPage(calls, { buttons: ["Allow once", "Deny"] }))
  assert.deepEqual(calls, [["card", "visible"], "scroll card", "settle viewport"])
})

test("centring scrolls only the nearest scrolling ancestor, never the overflow-hidden root", async () => {
  const root = { overflowY: "hidden", scrollTop: 0, scrollHeight: 900, clientHeight: 810, parentElement: null }
  const transcript = {
    overflowY: "auto",
    scrollTop: 100,
    scrollHeight: 2_000,
    clientHeight: 500,
    parentElement: root,
    getBoundingClientRect: () => ({ top: 100, height: 500 }),
  }
  const list = { overflowY: "visible", scrollHeight: 0, clientHeight: 0, parentElement: transcript }
  const element = {
    parentElement: list,
    getBoundingClientRect: () => ({ top: 900, height: 100 }),
  }
  const previous = globalThis.getComputedStyle
  globalThis.getComputedStyle = (node) => ({ overflowY: node.overflowY })
  try {
    await centerInScroller({
      async evaluate(action) {
        action(element)
      },
    })
  } finally {
    globalThis.getComputedStyle = previous
  }
  // 900 - 100 - (500 - 100) / 2 = 600 more: the element's middle at the transcript's middle.
  assert.equal(transcript.scrollTop, 700)
  assert.equal(root.scrollTop, 0)
})

test("settling the Workbench viewport unscrolls the document and the layout root only", async () => {
  const scrolled = () => ({ scrollTop: 80, scrollLeft: 4 })
  const fake = {
    scrollingElement: scrolled(),
    documentElement: scrolled(),
    body: scrolled(),
    roots: [scrolled()],
    querySelectorAll(selector) {
      assert.equal(selector, ".wb-root")
      return this.roots
    },
  }
  const previous = globalThis.document
  globalThis.document = fake
  try {
    await settleWorkbenchViewport({
      async evaluate(action) {
        action()
      },
    })
  } finally {
    globalThis.document = previous
  }
  for (const element of [fake.scrollingElement, fake.documentElement, fake.body, ...fake.roots]) {
    assert.deepEqual({ ...element }, { scrollTop: 0, scrollLeft: 0 })
  }
})

function memoryPage(calls, { pressed }) {
  const memory = {
    async getAttribute(name, options) {
      calls.push(["memory.getAttribute", name, options])
      return pressed ? "true" : "false"
    },
    async click(options) {
      calls.push(["memory.click", options])
    },
  }
  const region = {
    getByText(text, options) {
      calls.push(["region.getByText", text, options])
      return {
        first: () => ({
          async waitFor(options) {
            calls.push(["text.waitFor", options])
          },
        }),
      }
    },
  }
  return {
    getByRole(role, options) {
      calls.push(["page.getByRole", role, options])
      if (role === "button") return memory
      assert.equal(role, "region")
      return region
    },
    async evaluate() {
      calls.push(["page.evaluate"])
    },
  }
}

test("memory evidence opens Memory mode before waiting for the candidate", async () => {
  const calls = []
  await assertMemoryCandidate(memoryPage(calls, { pressed: false }), { content: "fact" })
  assert.deepEqual(calls, [
    ["page.getByRole", "button", { name: /^Memory/ }],
    ["memory.getAttribute", "aria-pressed", { timeout: 60_000 }],
    ["memory.click", { timeout: 60_000 }],
    ["page.getByRole", "region", { name: "Memory candidates", exact: true }],
    ["region.getByText", "fact", { exact: true }],
    ["text.waitFor", { state: "visible", timeout: 120_000 }],
    ["page.evaluate"],
  ])
})

test("memory evidence leaves an open Memory mode open", async () => {
  const calls = []
  await assertMemoryCandidate(memoryPage(calls, { pressed: true }), { content: "fact" })
  assert.equal(
    calls.some(([name]) => name === "memory.click"),
    false,
  )
  assert.deepEqual(calls.at(-2), ["text.waitFor", { state: "visible", timeout: 120_000 }])
})

test("approval evidence fails when the card offers Always allow", async () => {
  await assert.rejects(
    awaitApprovalCard(approvalPage([], { buttons: ["Allow once", "Always allow", "Deny"] })),
    /offers "Always allow"; the route gates this call with allowAlways: false/,
  )
})

test("approval evidence fails when Allow once or Deny is missing, or two cards are open", async () => {
  await assert.rejects(
    awaitApprovalCard(approvalPage([], { buttons: ["Deny"] })),
    /0 "Allow once" buttons, expected 1/,
  )
  await assert.rejects(
    awaitApprovalCard(approvalPage([], { buttons: ["Allow once"] })),
    /0 "Deny" buttons, expected 1/,
  )
  await assert.rejects(
    awaitApprovalCard(approvalPage([], { buttons: ["Allow once", "Deny"], cards: 2 })),
    /rendered 2 approval cards, expected 1/,
  )
})

test("expected root tool steps drop the plan, subagent and grouped repeat steps", () => {
  assert.deepEqual(expectedRootToolSteps(DEMO_PLAN_TOOLS), [
    "readDoc",
    "recall",
    "resolveDeparture",
    "computeNavlog",
    "remember",
  ])
  assert.deepEqual(expectedRootToolSteps(["fileFlightPlan"]), ["fileFlightPlan"])
  // A lone call is its own step; back-to-back repeats fold into one group.
  assert.deepEqual(expectedRootToolSteps(["getMetar", "lookupAirport", "getMetar"]), [
    "getMetar",
    "lookupAirport",
    "getMetar",
  ])
  assert.deepEqual(expectedRootToolSteps(["getMetar", "getMetar", "getTaf"]), ["getTaf"])
})

test("the AWC stub check names every endpoint the run never reached", () => {
  assert.doesNotThrow(() =>
    assertAwcStubServed({ airport: 2, metar: 1, taf: 1, windtemp: 1, gairmet: 1, airsigmet: 1 }),
  )
  assert.throws(
    () => assertAwcStubServed({ airport: 2, metar: 1, taf: 0, windtemp: 1, gairmet: 1 }),
    /never served \/taf, \/airsigmet/,
  )
})

test("failed restoration interaction handles its later connect rejection and closes once", async () => {
  const fixture = orchestrationFixture()
  const originalOpen = fixture.adapters.browser.open
  const reloadError = new Error("Workbench reload failed")
  const connectError = new Error("connect waiter closed later")
  const unhandled = []
  let rejectConnect
  let closeCount = 0
  const onUnhandled = (error) => unhandled.push(error)
  process.on("unhandledRejection", onUnhandled)
  try {
    fixture.adapters.browser.open = async (options) => {
      const session = await originalOpen(options)
      session.reloadAndRestore = (restoreOptions) =>
        restoreWorkbenchThread(
          {
            waitForResponse() {
              return new Promise((_, reject) => {
                rejectConnect = reject
              })
            },
            async reload() {
              throw reloadError
            },
          },
          restoreOptions,
        )
      session.close = async () => {
        closeCount += 1
        fixture.operations.push("close browser")
      }
      return session
    }

    await assert.rejects(
      captureDemo({
        repoRoot: "/repo",
        adapters: fixture.adapters,
        recordOnly: true,
        runIdFactory: () => "run-restoration-waiter-failure",
      }),
      (error) => {
        // The failure names its beat; the reload's own error is the cause.
        assert.equal(error.cause, reloadError)
        assert.match(error.message, /^Beat 10 \(reload\): Workbench reload failed$/)
        return true
      },
    )
    rejectConnect(connectError)
    await new Promise((resolve) => setImmediate(resolve))

    assert.deepEqual(unhandled, [])
    assert.equal(closeCount, 1)
    assert.equal(
      fixture.operations.indexOf("close browser") < fixture.operations.indexOf("stop workbench"),
      true,
    )
  } finally {
    process.off("unhandledRejection", onUnhandled)
  }
})

test("managed-child registry retains a child whose stop fails and retries it during final cleanup", async () => {
  const child = { name: "failed-start" }
  const unrelated = { name: "unrelated" }
  const calls = []
  let attempt = 0
  const registry = createManagedChildRegistry(async (candidate) => {
    calls.push(candidate)
    attempt += 1
    if (attempt === 1) throw new Error("first stop failed")
  })
  registry.track(child)
  await assert.rejects(registry.stop(child), /first stop failed/)
  await registry.stopRemaining()
  assert.deepEqual(calls, [child, child])
  assert.equal(calls.includes(unrelated), false)
})

test("managed command cancellation stops and confirms its exact owned child", async () => {
  const child = new EventEmitter()
  child.pid = 8123
  child.exitCode = null
  child.signalCode = null
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.stdout.setEncoding = () => {}
  child.stderr.setEncoding = () => {}
  const stopped = []
  const registry = createManagedChildRegistry(async (candidate) => {
    stopped.push(candidate)
    candidate.signalCode = "SIGTERM"
  })
  const controller = new AbortController()
  const cancellation = new Error("cancel build now")
  const command = runManagedCommand("pnpm", ["build"], {
    cwd: "/repo",
    childRegistry: registry,
    signal: controller.signal,
    spawn: () => child,
  })
  controller.abort(cancellation)

  await assert.rejects(command, (error) => error === cancellation)
  assert.deepEqual(stopped, [child])
  await registry.stopRemaining()
  assert.deepEqual(stopped, [child])
})

test("service readiness cancellation stops the just-started child exactly once", async () => {
  const child = new EventEmitter()
  child.exitCode = null
  child.signalCode = null
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.stdout.setEncoding = () => {}
  child.stderr.setEncoding = () => {}
  const stopped = []
  const registry = createManagedChildRegistry(async (candidate) => {
    stopped.push(candidate)
  })
  const controller = new AbortController()
  const cancellation = new Error("cancel readiness now")
  const starting = startHttpService({
    command: "npm",
    args: ["exec", "--", "b4", "dev"],
    cwd: "/repo/server",
    env: { PATH: "/bin" },
    readyUrl: "http://127.0.0.1:4100/healthz",
    service: "B4.run server",
    childRegistry: registry,
    signal: controller.signal,
    spawn: () => child,
    waitUntilReady(_url, candidate, options) {
      assert.equal(candidate, child)
      assert.equal(options.signal, controller.signal)
      return new Promise((_, reject) => {
        options.signal.addEventListener("abort", () => reject(options.signal.reason), {
          once: true,
        })
      })
    },
  })
  controller.abort(cancellation)

  await assert.rejects(starting, (error) => error.cause === cancellation)
  assert.deepEqual(stopped, [child])
  await registry.stopRemaining()
  assert.deepEqual(stopped, [child])
})

test("managed-service monitor reports post-readiness exit with bounded transcript", async () => {
  const child = new EventEmitter()
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.stdout.setEncoding = () => {}
  child.stderr.setEncoding = () => {}
  const monitor = createManagedServiceMonitor({
    child,
    service: "Workbench",
    maxTranscriptLength: 40,
  })
  monitor.arm()
  child.stdout.emit("data", "prefix-that-must-be-truncated-")
  child.stderr.emit("data", "fatal-tail-from-workbench")
  child.emit("exit", 7, null)
  await assert.rejects(monitor.unexpectedExit, (error) => {
    assert.match(error.message, /Workbench exited unexpectedly \(code 7\)/)
    assert.match(error.message, /fatal-tail-from-workbench/)
    assert.equal(error.message.includes("prefix-that-must"), false)
    return true
  })
})

test("expected managed-service cleanup cannot win a capture-phase race", async () => {
  const child = new EventEmitter()
  const monitor = createManagedServiceMonitor({
    child,
    service: "B4.run server",
  })
  monitor.arm()
  monitor.markExpectedExit()
  child.emit("exit", 0, null)
  assert.equal(
    await raceCapturePhase("close", async () => "phase complete", [monitor]),
    "phase complete",
  )
})

test("capture phase fails promptly when a ready service exits", async () => {
  const serviceFailure = Promise.reject(
    new Error("B4.run server exited unexpectedly (signal SIGTERM)\nserver-tail"),
  )
  serviceFailure.catch(() => {})
  await assert.rejects(
    raceCapturePhase("restoration", () => new Promise(() => {}), [
      { unexpectedExit: serviceFailure },
    ]),
    /B4.run server exited unexpectedly.*server-tail/s,
  )
})

test("capture signal handlers abort once, force on the second signal, and restore", () => {
  const calls = []
  const handlers = new Map()
  const signalAdapter = {
    on(signal, handler) {
      calls.push(["on", signal])
      handlers.set(signal, handler)
    },
    off(signal, handler) {
      calls.push(["off", signal])
      assert.equal(handlers.get(signal), handler)
      handlers.delete(signal)
    },
    forceExit(signal) {
      calls.push(["force", signal])
    },
  }
  const scope = installCaptureSignalHandlers({ signalAdapter })
  handlers.get("SIGINT")()
  assert.equal(scope.signal.aborted, true)
  assert.match(scope.signal.reason.message, /cancelled by SIGINT/)
  handlers.get("SIGTERM")()
  scope.restore()
  assert.deepEqual(calls, [
    ["on", "SIGINT"],
    ["on", "SIGTERM"],
    ["force", "SIGTERM"],
    ["off", "SIGINT"],
    ["off", "SIGTERM"],
  ])
})

function captureSignalFixture() {
  const calls = []
  const handlers = new Map()
  return {
    calls,
    handlers,
    adapter: {
      on(signal, handler) {
        calls.push(["on", signal])
        handlers.set(signal, handler)
      },
      off(signal, handler) {
        calls.push(["off", signal])
        assert.equal(handlers.get(signal), handler)
        handlers.delete(signal)
      },
      forceExit() {
        throw new Error("force exit must not run for one signal")
      },
    },
  }
}

test("SIGTERM during build aborts the command owner before capture restores handlers", {
  timeout: 1_000,
}, async () => {
  const fixture = orchestrationFixture()
  const signals = captureSignalFixture()
  let commandSettled = false
  fixture.adapters.commands.build = ({ signal }) =>
    new Promise((_, reject) => {
      signal.addEventListener(
        "abort",
        () => {
          fixture.operations.push("abort build child")
          commandSettled = true
          reject(signal.reason)
        },
        { once: true },
      )
      queueMicrotask(() => signals.handlers.get("SIGTERM")())
    })
  fixture.adapters.commands.stopRemaining = async () => {
    fixture.operations.push("confirm command children stopped")
  }

  await assert.rejects(
    captureDemo({
      repoRoot: "/repo",
      adapters: fixture.adapters,
      recordOnly: true,
      runIdFactory: () => "run-cancel-build",
      signalAdapter: signals.adapter,
    }),
    /cancelled by SIGTERM/,
  )
  assert.equal(commandSettled, true)
  assert.equal(fixture.operations.includes("confirm command children stopped"), true)
  assert.equal(signals.handlers.size, 0)
})

test("SIGTERM during B4.run readiness aborts and confirms the startup child before cleanup", {
  timeout: 1_000,
}, async () => {
  const fixture = orchestrationFixture()
  const signals = captureSignalFixture()
  let startupSettled = false
  fixture.adapters.processes.startB4 = ({ signal }) =>
    new Promise((_, reject) => {
      signal.addEventListener(
        "abort",
        () => {
          fixture.operations.push("stop startup child")
          startupSettled = true
          reject(signal.reason)
        },
        { once: true },
      )
      queueMicrotask(() => signals.handlers.get("SIGTERM")())
    })

  await assert.rejects(
    captureDemo({
      repoRoot: "/repo",
      adapters: fixture.adapters,
      recordOnly: true,
      runIdFactory: () => "run-cancel-readiness",
      signalAdapter: signals.adapter,
    }),
    /cancelled by SIGTERM/,
  )
  assert.equal(startupSettled, true)
  assert.equal(fixture.operations.includes("stop startup child"), true)
  assert.equal(fixture.operations.includes("close aimock"), true)
  assert.equal(fixture.operations.includes(`remove ${fixture.workspaceRoot}`), true)
  assert.equal(signals.handlers.size, 0)
})

test("capture awaits and closes a browser session acquired after cancellation", {
  timeout: 1_000,
}, async () => {
  const fixture = orchestrationFixture()
  const signals = captureSignalFixture()
  let resolveAcquisition
  let captureSettled = false
  let closeCount = 0
  const lateSession = {
    async close() {
      closeCount += 1
      fixture.operations.push("close late browser")
    },
  }
  fixture.adapters.browser.open = ({ signal }) => {
    assert.ok(signal instanceof AbortSignal)
    queueMicrotask(() => signals.handlers.get("SIGINT")())
    return new Promise((resolve) => {
      resolveAcquisition = resolve
    })
  }

  const outcome = captureDemo({
    repoRoot: "/repo",
    adapters: fixture.adapters,
    recordOnly: true,
    runIdFactory: () => "run-late-browser",
    signalAdapter: signals.adapter,
  })
    .then(() => ({ status: "fulfilled" }))
    .catch((error) => ({ error, status: "rejected" }))
    .finally(() => {
      captureSettled = true
    })
  await new Promise((resolve) => setImmediate(resolve))
  const settledBeforeAcquisition = captureSettled
  resolveAcquisition(lateSession)
  const result = await outcome

  assert.equal(settledBeforeAcquisition, false)
  assert.equal(result.status, "rejected")
  assert.match(result.error.message, /cancelled by SIGINT/)
  assert.equal(closeCount, 1)
  assert.equal(
    fixture.operations.indexOf("close late browser") < fixture.operations.indexOf("stop workbench"),
    true,
  )
  assert.equal(signals.handlers.size, 0)
})

test("capture closes the browser and awaits an aborted session action before service cleanup", {
  timeout: 1_000,
}, async () => {
  const fixture = orchestrationFixture()
  const signals = captureSignalFixture()
  const originalOpen = fixture.adapters.browser.open
  let rejectAction
  let closeCount = 0
  let captureSettled = false
  fixture.adapters.browser.open = async (options) => {
    const session = await originalOpen(options)
    session.sendPlan = ({ signal }) =>
      new Promise((_, reject) => {
        rejectAction = () => {
          fixture.operations.push("session action settled")
          reject(signal.reason)
        }
        signal.addEventListener(
          "abort",
          () => fixture.operations.push("session action observed abort"),
          { once: true },
        )
        queueMicrotask(() => signals.handlers.get("SIGINT")())
      })
    session.close = async () => {
      closeCount += 1
      fixture.operations.push("close browser")
    }
    return session
  }

  const outcome = captureDemo({
    repoRoot: "/repo",
    adapters: fixture.adapters,
    recordOnly: true,
    runIdFactory: () => "run-session-action-cancel",
    signalAdapter: signals.adapter,
  })
    .then(() => ({ status: "fulfilled" }))
    .catch((error) => ({ error, status: "rejected" }))
    .finally(() => {
      captureSettled = true
    })
  await new Promise((resolve) => setImmediate(resolve))
  const settledBeforeAction = captureSettled
  const stoppedBeforeAction = fixture.operations.includes("stop workbench")
  rejectAction()
  const result = await outcome

  assert.equal(settledBeforeAction, false)
  assert.equal(stoppedBeforeAction, false)
  assert.equal(result.status, "rejected")
  assert.match(result.error.message, /cancelled by SIGINT/)
  assert.equal(closeCount, 1)
  assert.equal(
    fixture.operations.indexOf("session action settled") <
      fixture.operations.indexOf("stop workbench"),
    true,
  )
  assert.equal(signals.handlers.size, 0)
})

test("capture retains and awaits its memoized browser finalization after cancellation", {
  timeout: 1_000,
}, async () => {
  const fixture = orchestrationFixture()
  const signals = captureSignalFixture()
  const originalOpen = fixture.adapters.browser.open
  let resolveFinalization
  let closeCount = 0
  let captureSettled = false
  fixture.adapters.browser.open = async (options) => {
    const session = await originalOpen(options)
    let closePromise
    session.close = () => {
      closeCount += 1
      fixture.operations.push("begin browser finalization")
      queueMicrotask(() => signals.handlers.get("SIGTERM")())
      closePromise ??= new Promise((resolve) => {
        resolveFinalization = () => {
          fixture.operations.push("browser finalization settled")
          resolve({ videoPath: `${options.recordingsDir}/demo.webm` })
        }
      })
      return closePromise
    }
    return session
  }

  const outcome = captureDemo({
    repoRoot: "/repo",
    adapters: fixture.adapters,
    recordOnly: true,
    runIdFactory: () => "run-finalization-cancel",
    signalAdapter: signals.adapter,
  })
    .then(() => ({ status: "fulfilled" }))
    .catch((error) => ({ error, status: "rejected" }))
    .finally(() => {
      captureSettled = true
    })
  await new Promise((resolve) => setImmediate(resolve))
  const settledBeforeFinalization = captureSettled
  const stoppedBeforeFinalization = fixture.operations.includes("stop workbench")
  resolveFinalization()
  const result = await outcome

  assert.equal(settledBeforeFinalization, false)
  assert.equal(stoppedBeforeFinalization, false)
  assert.equal(result.status, "rejected")
  assert.match(result.error.message, /cancelled by SIGTERM/)
  assert.equal(closeCount, 1)
  assert.equal(
    fixture.operations.indexOf("browser finalization settled") <
      fixture.operations.indexOf("stop workbench"),
    true,
  )
  assert.equal(signals.handlers.size, 0)
})

function closeFixture(calls, { failAt } = {}) {
  const step = (name, value) => async () => {
    calls.push(name)
    if (name === failAt) throw new Error(`${name} failed`)
    return value
  }
  return {
    recorder: {
      stop: step("stop screencast", {
        frames: [{ file: "frame-000000.png", timestamp: 100 }],
        stoppedAtEpochMs: 101_000,
      }),
    },
    session: { detach: step("detach") },
    context: { close: step("close context") },
    browser: { close: step("close browser") },
    framesDir: "/runs/run-c/screencast-frames",
    outputPath: "/runs/run-c/screencast.mp4",
    async remove(path) {
      calls.push(`remove ${path}`)
    },
    async assemble(options) {
      calls.push(["assemble", options])
      return { videoPath: options.outputPath, screencast: { firstFrameEpochMs: 100_000 } }
    },
  }
}

test("browser cleanup stops the screencast, then the session, the context and Chromium, then assembles", async () => {
  const calls = []
  const signal = new AbortController().signal
  const result = await closeBrowserResources({ ...closeFixture(calls), finalize: true, signal })
  assert.deepEqual(calls, [
    "stop screencast",
    "detach",
    "close context",
    "close browser",
    [
      "assemble",
      {
        framesDir: "/runs/run-c/screencast-frames",
        frames: [{ file: "frame-000000.png", timestamp: 100 }],
        endEpochMs: 101_000,
        outputPath: "/runs/run-c/screencast.mp4",
        signal,
      },
    ],
  ])
  assert.deepEqual(result, {
    videoPath: "/runs/run-c/screencast.mp4",
    screencast: { firstFrameEpochMs: 100_000 },
  })
})

test("browser cleanup without finalizing, or after a failed step, only removes the frames", async () => {
  const unfinalized = []
  assert.deepEqual(await closeBrowserResources(closeFixture(unfinalized)), {})
  assert.deepEqual(unfinalized, [
    "stop screencast",
    "detach",
    "close context",
    "close browser",
    "remove /runs/run-c/screencast-frames",
  ])
  const failed = []
  await assert.rejects(
    closeBrowserResources({ ...closeFixture(failed, { failAt: "close context" }), finalize: true }),
    /close context failed/,
  )
  // Chromium still closes, nothing is assembled, and the frames go.
  assert.deepEqual(failed, [
    "stop screencast",
    "detach",
    "close context",
    "close browser",
    "remove /runs/run-c/screencast-frames",
  ])
})

/** A DevTools session that records what the recorder sends and lets the test emit frames. */
function fakeCdpSession() {
  const sent = []
  const listeners = new Map()
  return {
    sent,
    listeners,
    on(event, listener) {
      listeners.set(event, listener)
    },
    off(event, listener) {
      if (listeners.get(event) === listener) listeners.delete(event)
    },
    async send(method, params) {
      sent.push(params === undefined ? [method] : [method, params])
    },
    emit(timestamp, sessionId, data = "AAEC") {
      listeners.get("Page.screencastFrame")({ data, metadata: { timestamp }, sessionId })
    },
  }
}

test("screencast recorder writes every frame with its timestamp and acknowledges it", async () => {
  const session = fakeCdpSession()
  const writes = []
  const recorder = createScreencastRecorder({
    session,
    framesDir: "/runs/run-d/screencast-frames",
    async mkdir(path, options) {
      writes.push(["mkdir", path, options])
    },
    async writeFile(path, bytes) {
      writes.push([path, [...bytes]])
    },
    wallClock: () => 1_791_000_012_000,
  })
  await recorder.start()
  assert.deepEqual(session.sent, [["Page.startScreencast", { ...SCREENCAST_OPTIONS }]])
  session.emit(1_791_000_010.25, 7)
  session.emit(1_791_000_011.5, 8)
  const recording = await recorder.stop()
  assert.deepEqual(recording, {
    frames: [
      { file: "frame-000000.png", timestamp: 1_791_000_010.25 },
      { file: "frame-000001.png", timestamp: 1_791_000_011.5 },
    ],
    stoppedAtEpochMs: 1_791_000_012_000,
  })
  assert.deepEqual(writes, [
    ["mkdir", "/runs/run-d/screencast-frames", { recursive: true }],
    ["/runs/run-d/screencast-frames/frame-000000.png", [0, 1, 2]],
    ["/runs/run-d/screencast-frames/frame-000001.png", [0, 1, 2]],
  ])
  assert.deepEqual(session.sent.slice(1), [
    ["Page.screencastFrameAck", { sessionId: 7 }],
    ["Page.screencastFrameAck", { sessionId: 8 }],
    ["Page.stopScreencast"],
  ])
  assert.equal(session.listeners.has("Page.screencastFrame"), false)
  // Stopping twice is one stop.
  assert.equal(await recorder.stop(), recording)
})

test("screencast recorder fails its stop on a lost write or a frame without a timestamp", async () => {
  const session = fakeCdpSession()
  const recorder = createScreencastRecorder({
    session,
    framesDir: "/frames",
    async mkdir() {},
    async writeFile() {
      throw new Error("disk full")
    },
  })
  await recorder.start()
  session.emit(Number.NaN, 1)
  await assert.rejects(recorder.stop(), (error) => {
    assert.ok(error instanceof AggregateError)
    assert.match(error.message, /without a timestamp/)
    assert.match(error.message, /disk full/)
    return true
  })
})

test("screencast concat gives each frame its real duration and the last one up to the end", () => {
  const list = screencastConcat(
    [
      { file: "frame-000000.png", timestamp: 100 },
      { file: "frame-000001.png", timestamp: 100.04 },
      // A paint at the same instant as the next: dropped.
      { file: "frame-000002.png", timestamp: 103.04 },
      { file: "frame-000003.png", timestamp: 103.04 },
    ],
    105_000,
  )
  assert.equal(
    list,
    [
      "ffconcat version 1.0",
      "file 'frame-000000.png'",
      "duration 0.040000",
      // A three-second hold with no paint is one frame shown for three seconds.
      "file 'frame-000001.png'",
      "duration 3.000000",
      "file 'frame-000003.png'",
      "duration 1.960000",
      "file 'frame-000003.png'",
      "",
    ].join("\n"),
  )
  // A last frame at (or after) the end still lasts one output frame.
  assert.match(screencastConcat([{ file: "f.png", timestamp: 10 }], 10_000), /duration 0\.033333/)
  assert.throws(() => screencastConcat([], 1), /no frames/)
  // A frame stamped slightly before the one ahead of it plays in timestamp order.
  assert.equal(
    screencastConcat(
      [
        { file: "a.png", timestamp: 2 },
        { file: "b.png", timestamp: 2.1 },
        { file: "c.png", timestamp: 2.05 },
      ],
      3_000,
    ),
    [
      "ffconcat version 1.0",
      "file 'a.png'",
      "duration 0.050000",
      "file 'c.png'",
      "duration 0.050000",
      "file 'b.png'",
      "duration 0.900000",
      "file 'b.png'",
      "",
    ].join("\n"),
  )
  assert.throws(
    () =>
      screencastConcat(
        [
          { file: "a.png", timestamp: 3 },
          { file: "b.png", timestamp: 1.5 },
        ],
        4_000,
      ),
    /more than a second earlier than the frame before it/,
  )
  assert.throws(() => screencastConcat([{ file: "a'.png", timestamp: 1 }], 2_000), /unsafe file name/)
})

test("screencast assembly resamples to 30 fps 4:4:4 and always removes the frames", async () => {
  const calls = []
  const frames = [
    { file: "frame-000000.png", timestamp: 100 },
    { file: "frame-000001.png", timestamp: 101 },
  ]
  const result = await assembleScreencastVideo({
    framesDir: "/runs/run-e/screencast-frames",
    frames,
    endEpochMs: 102_000,
    outputPath: "/runs/run-e/screencast.mp4",
    async writeFile(path, text) {
      calls.push(["write", path, text])
    },
    async run(command, args) {
      calls.push([command, args])
    },
    async remove(path) {
      calls.push(["remove", path])
    },
  })
  assert.deepEqual(calls[0], [
    "write",
    "/runs/run-e/screencast-frames/frames.ffconcat",
    screencastConcat(frames, 102_000),
  ])
  assert.deepEqual(calls[1], [
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      "/runs/run-e/screencast-frames/frames.ffconcat",
      "-vf",
      "fps=30,format=yuv444p",
      "-an",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "8",
      "/runs/run-e/screencast.mp4",
    ],
  ])
  assert.deepEqual(calls[2], ["remove", "/runs/run-e/screencast-frames"])
  assert.deepEqual(result, {
    videoPath: "/runs/run-e/screencast.mp4",
    screencast: {
      format: "png",
      scale: 1,
      frameCount: 2,
      firstFrameEpochMs: 100_000,
      endEpochMs: 102_000,
      motion: { frames: 0, fps: 0, p90GapMs: 0 },
    },
  })
  // Gaps under 250 ms are motion; a longer one is a hold.
  assert.deepEqual(
    screencastMotion([
      { timestamp: 1 },
      { timestamp: 1.02 },
      { timestamp: 1.06 },
      { timestamp: 4 },
      { timestamp: 4.04 },
    ]),
    { frames: 3, fps: 30, p90GapMs: 40 },
  )

  const aborted = []
  const controller = new AbortController()
  await assert.rejects(
    assembleScreencastVideo({
      framesDir: "/f",
      frames,
      endEpochMs: 102_000,
      outputPath: "/o.mp4",
      signal: controller.signal,
      async writeFile() {},
      async run() {
        controller.abort(new Error("cancel assembly"))
        throw new Error("ffmpeg killed")
      },
      async remove(path) {
        aborted.push(path)
      },
    }),
    /ffmpeg killed/,
  )
  assert.deepEqual(aborted, ["/f"])
})
test("browser acquisition closes Chromium when context creation fails", async () => {
  const calls = []
  const acquisitionError = new Error("context creation failed")
  const chromium = {
    async launch() {
      calls.push("launch")
      return {
        async newContext() {
          calls.push("new context")
          throw acquisitionError
        },
        async close() {
          calls.push("close browser")
        },
      }
    },
  }

  await assert.rejects(
    createBrowserResources({
      chromium,
      recordingsDir: "/ignored/raw-recordings",
      viewport: { width: 1440, height: 810 },
    }),
    (error) => {
      assert.equal(error, acquisitionError)
      return true
    },
  )
  assert.deepEqual(calls, ["launch", "new context", "close browser"])
})

test("browser acquisition records a lossless screencast, reduces motion and hides the Next dev badge", async () => {
  const calls = []
  const session = { name: "cdp" }
  const page = { name: "page" }
  const recorder = {
    async start() {
      calls.push(["start screencast"])
    },
  }
  const chromium = {
    async launch(options) {
      calls.push(["launch", options])
      return {
        async newContext(options) {
          calls.push(["new context", options])
          return {
            async addInitScript(script) {
              calls.push(["init script", script])
            },
            async newPage() {
              calls.push(["new page"])
              return page
            },
            async newCDPSession(target) {
              assert.equal(target, page)
              calls.push(["cdp session"])
              return session
            },
          }
        },
      }
    },
  }
  const resources = await createBrowserResources({
    chromium,
    recordingsDir: "/runs/run-a",
    viewport: { width: 1440, height: 810 },
    createRecorder(options) {
      calls.push(["recorder", options])
      return recorder
    },
  })
  assert.equal(resources.recorder, recorder)
  assert.equal(resources.framesDir, "/runs/run-a/screencast-frames")
  assert.equal(resources.outputPath, "/runs/run-a/screencast.mp4")
  assert.deepEqual(calls, [
    ["launch", { headless: true, args: ["--force-device-scale-factor=1"] }],
    [
      "new context",
      { viewport: { width: 1440, height: 810 }, deviceScaleFactor: 1, reducedMotion: "reduce" },
    ],
    ["init script", HIDE_NEXT_DEV_INDICATOR],
    ["new page"],
    ["cdp session"],
    ["recorder", { session, framesDir: "/runs/run-a/screencast-frames" }],
    ["start screencast"],
  ])
  // Scale 1 by measurement: 2x kept up at about 14 fps in motion, 1x at about 41.
  assert.equal(SCREENCAST_SCALE, 1)
  assert.deepEqual(SCREENCAST_OPTIONS, {
    format: "png",
    maxWidth: 1440,
    maxHeight: 810,
    everyNthFrame: 1,
  })
  assert.match(HIDE_NEXT_DEV_INDICATOR, /nextjs-portal \{ display: none !important; \}/)
})

test("browser acquisition stops a started screencast and removes its frames when it fails late", async () => {
  const calls = []
  const failure = new Error("screencast start failed")
  const chromium = {
    async launch() {
      return {
        async newContext() {
          return {
            async addInitScript() {},
            async newPage() {
              return {
                async close() {
                  calls.push("close page")
                },
              }
            },
            async newCDPSession() {
              return {
                async detach() {
                  calls.push("detach")
                },
              }
            },
            async close() {
              calls.push("close context")
            },
          }
        },
        async close() {
          calls.push("close browser")
        },
      }
    },
  }
  await assert.rejects(
    createBrowserResources({
      chromium,
      recordingsDir: "/runs/run-b",
      viewport: { width: 1440, height: 810 },
      createRecorder: () => ({
        async start() {
          throw failure
        },
        async stop() {
          calls.push("stop screencast")
        },
      }),
      async remove(path) {
        calls.push(`remove ${path}`)
      },
    }),
    (error) => error === failure,
  )
  assert.deepEqual(calls, [
    "stop screencast",
    "detach",
    "close page",
    "close context",
    "close browser",
    "remove /runs/run-b/screencast-frames",
  ])
})
test("browser acquisition rolls back a late Chromium launch after abort", async () => {
  const calls = []
  const controller = new AbortController()
  const cancellation = new Error("cancel browser launch")
  let resolveLaunch
  const browser = {
    async newContext() {
      calls.push("new context")
      throw new Error("context must not start after cancellation")
    },
    async close() {
      calls.push("close browser")
    },
  }
  const acquiring = createBrowserResources({
    chromium: {
      launch() {
        calls.push("launch")
        return new Promise((resolve) => {
          resolveLaunch = resolve
        })
      },
    },
    recordingsDir: "/ignored/raw-recordings",
    viewport: { width: 1440, height: 810 },
    signal: controller.signal,
  })
  controller.abort(cancellation)
  resolveLaunch(browser)

  await assert.rejects(acquiring, (error) => error === cancellation)
  assert.deepEqual(calls, ["launch", "close browser"])
})

test("browser acquisition closes context then Chromium when page creation fails", async () => {
  const calls = []
  const acquisitionError = new Error("page creation failed")
  const chromium = {
    async launch() {
      calls.push("launch")
      return {
        async newContext() {
          calls.push("new context")
          return {
            async addInitScript() {
              calls.push("init script")
            },
            async newPage() {
              calls.push("new page")
              throw acquisitionError
            },
            async close() {
              calls.push("close context")
            },
          }
        },
        async close() {
          calls.push("close browser")
        },
      }
    },
  }

  await assert.rejects(
    createBrowserResources({
      chromium,
      recordingsDir: "/ignored/raw-recordings",
      viewport: { width: 1440, height: 810 },
    }),
    (error) => {
      assert.equal(error, acquisitionError)
      return true
    },
  )
  assert.deepEqual(calls, [
    "launch",
    "new context",
    "init script",
    "new page",
    "close context",
    "close browser",
  ])
})

test("capture invokes the future encoder after finalizing recordings and summary", async () => {
  const fixture = orchestrationFixture()
  await captureDemo({
    repoRoot: "/repo",
    adapters: fixture.adapters,
    recordOnly: false,
    runIdFactory: () => "run-unit-encode",
    async encodeCaptureArtifacts(options) {
      fixture.operations.push("encode capture")
      assert.ok(options.signal instanceof AbortSignal)
      assert.equal(
        options.summaryPath,
        "/repo/docs/brand/demo/artifacts/runs/run-unit-encode/capture-summary.json",
      )
      assert.equal(
        options.summary.videoPath,
        "/repo/docs/brand/demo/raw-recordings/runs/run-unit-encode/screencast.mp4",
      )
    },
  })

  assert.deepEqual(fixture.operations.slice(-8), [
    "close browser",
    "publish summary",
    "encode capture",
    "stop workbench",
    "stop server",
    "close AWC stub",
    "close aimock",
    `remove ${fixture.workspaceRoot}`,
  ])
})

test("SIGTERM during encoding aborts and awaits the encoder before final cleanup", {
  timeout: 1_000,
}, async () => {
  const fixture = orchestrationFixture()
  const signals = captureSignalFixture()
  let encoderSettled = false
  let encoderSignal

  await assert.rejects(
    captureDemo({
      repoRoot: "/repo",
      adapters: fixture.adapters,
      recordOnly: false,
      runIdFactory: () => "run-cancel-encoder",
      signalAdapter: signals.adapter,
      encodeCaptureArtifacts(options) {
        encoderSignal = options.signal
        return new Promise((_, reject) => {
          options.signal.addEventListener(
            "abort",
            () => {
              fixture.operations.push("abort encoder child")
              encoderSettled = true
              reject(options.signal.reason)
            },
            { once: true },
          )
          queueMicrotask(() => signals.handlers.get("SIGTERM")())
        })
      },
    }),
    /cancelled by SIGTERM/,
  )

  assert.ok(encoderSignal instanceof AbortSignal)
  assert.equal(encoderSettled, true)
  assert.equal(fixture.operations.includes("abort encoder child"), true)
  assert.deepEqual(fixture.operations.slice(-6), [
    "stop workbench",
    "stop server",
    "close AWC stub",
    "close aimock",
    `remove ${fixture.workspaceRoot}`,
    "remove /repo/docs/brand/demo/artifacts/runs/run-cancel-encoder/capture-summary.json",
  ])
  assert.equal(signals.handlers.size, 0)
})

test("capture publishes a versioned run-specific manifest with deterministic scene boundaries", async () => {
  // The screencast's first frame came 2.5 s before the timeline started.
  const fixture = orchestrationFixture({ firstFrameEpochMs: CAPTURE_NOW - 2_500 })
  let tick = 1_000
  const holds = []
  const summary = await captureDemo({
    repoRoot: "/repo",
    adapters: fixture.adapters,
    recordOnly: true,
    runIdFactory: () => "run-unit-manifest",
    timing: {
      now() {
        const value = tick
        tick += 100
        return value
      },
      async sleep(durationMs) {
        holds.push(durationMs)
      },
    },
    holdDurations: { mapMs: 700, approvalMs: 800, memoryMs: 900 },
    wallClock: () => CAPTURE_NOW,
  })

  assert.equal(summary.schemaVersion, 1)
  assert.equal(summary.runId, "run-unit-manifest")
  assert.deepEqual(summary.toolchain, {
    node: "v24.19.0",
    pnpm: "10.33.0",
  })
  assert.deepEqual(summary.paths, {
    artifactsRoot: "/repo/docs/brand/demo/artifacts/runs/run-unit-manifest",
    recordingsRoot: "/repo/docs/brand/demo/raw-recordings/runs/run-unit-manifest",
    logs: {
      stdout: "/repo/docs/brand/demo/artifacts/runs/run-unit-manifest/test.stdout.log",
      stderr: "/repo/docs/brand/demo/artifacts/runs/run-unit-manifest/test.stderr.log",
      result: "/repo/docs/brand/demo/artifacts/runs/run-unit-manifest/test.result.json",
    },
    recording: "/repo/docs/brand/demo/raw-recordings/runs/run-unit-manifest/screencast.mp4",
  })
  assert.deepEqual(Object.keys(summary.videoTimeline.scenes), Object.keys(BEAT_SCENES))
  let previousEnd = -1
  for (const boundary of Object.values(summary.videoTimeline.scenes)) {
    assert.equal(Number.isFinite(boundary.startMs), true)
    assert.equal(boundary.endMs >= boundary.startMs, true)
    assert.equal(boundary.startMs >= previousEnd, true)
    previousEnd = boundary.endMs
  }
  // Each app beat's holds, in order: ask; weather; navlog (map, then the
  // sheet); file (the card, then the reply); reload (the memory, then the
  // restored thread). Code, title and close beats hold inside the director.
  assert.deepEqual(holds, [2_000, 2_500, 700, 2_500, 800, 2_000, 900, 2_000])
  // Scene times map to video time through the wall-clock offset between the
  // timeline's start and the first screencast frame.
  assert.equal(summary.videoTimeline.startedAtEpochMs, CAPTURE_NOW)
  assert.equal(summary.videoTimeline.videoOffsetMs, 2_500)
  assert.equal(
    createTrimPlan(summary).start,
    (summary.videoTimeline.scenes["beat-00-title"].startMs + 2_500) / 1_000,
  )
  // Only the successful run's close finalizes the recording.
  assert.equal(fixture.closes.length, 1)
  assert.equal(fixture.closes[0].finalize, true)
  assert.ok(fixture.closes[0].signal instanceof AbortSignal)
  assert.deepEqual(summary.evidence, {
    scenarioNow: CAPTURE_NOW,
    departureUtc: CAPTURE_SCENARIO.departureUtc,
    prompt: DEMO_PROMPT,
    filePrompt: DEMO_FILE_PROMPT,
    planTools: DEMO_PLAN_TOOLS,
    fileTools: ["fileFlightPlan"],
    planAnswer: CAPTURE_SCENARIO.planAnswer,
    filedAnswer: CAPTURE_SCENARIO.filedAnswer,
    awcHits: { airport: 1, metar: 1, taf: 1, windtemp: 1, gairmet: 1, airsigmet: 1 },
    threadId: "thread-unit-1",
    connectUrl: "http://127.0.0.1:4101/api/copilotkit/agent/default/connect",
  })
})

test("distinct run ids own disjoint raw and artifact roots", async () => {
  const first = orchestrationFixture()
  const second = orchestrationFixture()
  await Promise.all([
    captureDemo({
      repoRoot: "/repo",
      adapters: first.adapters,
      recordOnly: true,
      runIdFactory: () => "run-concurrent-a",
    }),
    captureDemo({
      repoRoot: "/repo",
      adapters: second.adapters,
      recordOnly: true,
      runIdFactory: () => "run-concurrent-b",
    }),
  ])
  for (const write of first.writes) assert.match(write.path, /\/runs\/run-concurrent-a\//)
  for (const write of second.writes) assert.match(write.path, /\/runs\/run-concurrent-b\//)
})

test("successful summaries publish atomically and failed runs leave no success summary", async () => {
  const success = orchestrationFixture()
  await captureDemo({
    repoRoot: "/repo",
    adapters: success.adapters,
    recordOnly: true,
    runIdFactory: () => "run-atomic-success",
  })
  assert.deepEqual(success.renames, [
    {
      from: "/repo/docs/brand/demo/artifacts/runs/run-atomic-success/capture-summary.json.tmp",
      to: "/repo/docs/brand/demo/artifacts/runs/run-atomic-success/capture-summary.json",
    },
  ])

  const failed = orchestrationFixture({ failAt: "scenario" })
  await assert.rejects(
    captureDemo({
      repoRoot: "/repo",
      adapters: failed.adapters,
      recordOnly: true,
      runIdFactory: () => "run-atomic-failure",
    }),
    /scenario failed/,
  )
  assert.equal(
    failed.writes.some(({ path }) => path.includes("capture-summary.json")),
    false,
  )
  assert.deepEqual(failed.renames, [])
})

test("record-only capture never invokes the future encoder", async () => {
  const fixture = orchestrationFixture()
  let invoked = false
  await captureDemo({
    repoRoot: "/repo",
    adapters: fixture.adapters,
    recordOnly: true,
    async encodeCaptureArtifacts() {
      invoked = true
    },
  })
  assert.equal(invoked, false)
})

test("non-record-only capture cleans up when the encoder fails", async () => {
  const fixture = orchestrationFixture()
  await assert.rejects(
    captureDemo({
      repoRoot: "/repo",
      adapters: fixture.adapters,
      recordOnly: false,
      async encodeCaptureArtifacts() {
        throw new Error("encoder failed")
      },
    }),
    /encoder failed/,
  )
  assert.deepEqual(fixture.operations.slice(-6, -1), [
    "stop workbench",
    "stop server",
    "close AWC stub",
    "close aimock",
    `remove ${fixture.workspaceRoot}`,
  ])
  assert.match(
    fixture.operations.at(-1),
    /^remove \/repo\/docs\/brand\/demo\/artifacts\/runs\/[A-Za-z0-9_-]+\/capture-summary\.json$/,
  )
})

const EXPECTED_UPLOAD_PATHS = ["b4/demo/product-loop.mp4", "b4/demo/product-loop.webm"]
const AUTHORIZED_MEDIA_STORE_ID = "store_9RQ8eZyGheVy0wOp"
const AUTHORIZED_MEDIA_ORIGIN = "https://9rq8ezyghevy0wop.public.blob.vercel-storage.com"

function authorizedLegacyToken(secret) {
  return `vercel_blob_rw_9RQ8eZyGheVy0wOp_${secret}`
}

const AUTHORIZED_LEGACY_TOKEN = authorizedLegacyToken("testsecret")

function validUploadFixture(repoRoot = "/repo", runId = "run-upload") {
  const fixture = validManifestLayout(repoRoot, runId)
  fixture.manifest.captions = { ...MEDIA_CAPTIONS }
  return fixture
}

function uploadBodies(manifest) {
  return new Map(
    EXPECTED_UPLOAD_PATHS.map((pathname) => {
      const [name, format] = pathname.slice("b4/demo/".length).split(".")
      const sourcePath = manifest.clips[name][format]
      return [sourcePath, Buffer.from(`immutable:${pathname}`)]
    }),
  )
}

function validatedUploadMedia(pointer, manifest, bodies = uploadBodies(manifest)) {
  return {
    pointer,
    manifest,
    sourceFiles: new Map(
      [...bodies].map(([sourcePath, body]) => [
        sourcePath,
        {
          size: body.byteLength,
          probe: { validated: true },
          sha256: createHash("sha256").update(body).digest("hex"),
        },
      ]),
    ),
  }
}

function response(status, contentType) {
  return {
    status,
    headers: new Headers(contentType === undefined ? {} : { "content-type": contentType }),
  }
}

function inspectErrorSurface(error) {
  const seen = new Set()
  function inspect(value) {
    if (value === null || typeof value !== "object") return value
    if (seen.has(value)) return "<circular>"
    seen.add(value)
    return Object.fromEntries(
      Reflect.ownKeys(value).map((key) => [String(key), inspect(value[key])]),
    )
  }
  return JSON.stringify(inspect(error))
}

test("upload plan binds the exact suffix-free paths to the validated run manifest", () => {
  const repoRoot = "/repo"
  const { pointer, manifest } = validUploadFixture(repoRoot)
  const plan = createUploadPlan({
    repoRoot,
    pointer,
    manifest,
    baseUrl: AUTHORIZED_MEDIA_ORIGIN,
  })

  assert.deepEqual(MEDIA_UPLOAD_PATHS, EXPECTED_UPLOAD_PATHS)
  assert.deepEqual(
    plan.map(({ pathname }) => pathname),
    EXPECTED_UPLOAD_PATHS,
  )
  assert.deepEqual(
    plan.map(({ sourcePath }) => sourcePath),
    EXPECTED_UPLOAD_PATHS.map(
      (pathname) =>
        `${repoRoot}/docs/brand/demo/artifacts/runs/run-upload/output/${pathname.slice("b4/demo/".length)}`,
    ),
  )
  assert.deepEqual(
    plan.map(({ contentType }) => contentType),
    EXPECTED_UPLOAD_PATHS.map((pathname) =>
      pathname.endsWith(".mp4") ? "video/mp4" : "video/webm",
    ),
  )
  assert.deepEqual(
    plan.map(({ url }) => url),
    EXPECTED_UPLOAD_PATHS.map((pathname) => `${AUTHORIZED_MEDIA_ORIGIN}/${pathname}`),
  )

  assert.throws(
    () =>
      createUploadPlan({
        repoRoot,
        pointer,
        manifest: {
          ...manifest,
          clips: {
            ...manifest.clips,
            "product-loop": {
              ...manifest.clips["product-loop"],
              mp4: "/tmp/unbound/product-loop.mp4",
            },
          },
        },
        baseUrl: AUTHORIZED_MEDIA_ORIGIN,
      }),
    /product-loop\.mp4.*expected run output root/,
  )
})

test("upload options default to dry run and reject conflicting or unknown flags", () => {
  assert.deepEqual(parseUploadArguments([]), { apply: false })
  assert.deepEqual(parseUploadArguments(["--dry-run"]), { apply: false })
  assert.deepEqual(parseUploadArguments(["--", "--apply"]), { apply: true })
  assert.throws(() => parseUploadArguments(["--dry-run", "--apply"]), /Usage:.*--dry-run.*--apply/)
  assert.throws(() => parseUploadArguments(["--force"]), /Usage:/)
})

test("recording guide documents the local development OIDC requirement", async () => {
  const guide = await readFile(join(import.meta.dirname, "../recording-guide.md"), "utf8")
  assert.match(guide, /vercel env pull/u)
  assert.match(guide, /local OIDC tokens.*development/u)
  assert.match(guide, /store connection.*include.*development/u)
  const [, committedOutputs] =
    guide.match(/Committed outputs are:\n\n```text\n([\s\S]*?)\n```/u) ?? []
  assert.ok(committedOutputs, "recording guide must list committed outputs")
  assert.match(committedOutputs, /^apps\/web\/app\/lib\/demo-media\.json$/mu)
})

test("upload validation rejects unsafe bases and randomized or nested path suffixes", () => {
  assert.equal(validatePublicBaseUrl(AUTHORIZED_MEDIA_ORIGIN), AUTHORIZED_MEDIA_ORIGIN)
  assert.equal(validatePublicBaseUrl("https://[2001:db8::1]"), "https://[2001:db8::1]")
  assert.equal(validatePublicBaseUrl("https://xn--xample-9ua.com"), "https://xn--xample-9ua.com")
  for (const unsafeBase of [
    "http://b4-media.example.com",
    "https://user:secret@b4-media.example.com",
    "https://b4-media.example.com:443",
    " https://b4-media.example.com",
    "https://b4-media.example.com ",
    "https:\\b4-media.example.com",
    "HTTPS://b4-media.example.com",
    "https://B4.run-Media.example.com",
    "https://éxample.com",
    "https://[2001:0db8::1]",
    "https://b4-media.example.com/",
    "https://b4-media.example.com/prefix",
    "https://b4-media.example.com?token=secret",
    "not a URL",
  ]) {
    assert.throws(() => validatePublicBaseUrl(unsafeBase), /public base URL/i)
  }
  for (const unsafePath of [
    "demo/product-loop.mp4",
    "b4/demo/product-loop-abc123.mp4",
    "demo/nested/product-loop.mp4",
    "../demo/product-loop.mp4",
    "demo/product-loop.mov",
    "demo/product-loop.mp4?download=1",
  ]) {
    assert.throws(() => validateUploadPathname(unsafePath), /stable media path/i)
  }
  for (const pathname of EXPECTED_UPLOAD_PATHS) {
    assert.equal(validateUploadPathname(pathname), pathname)
  }
})

test("dry run validates local media but performs no network or catalog I/O", async () => {
  const { pointer, manifest } = validUploadFixture()
  const lines = []
  let validationCalls = 0
  const env = new Proxy(
    {},
    {
      get(_target, property) {
        if (
          [
            "VERCEL_OIDC_TOKEN",
            "BLOB_STORE_ID",
            "BLOB_READ_WRITE_TOKEN",
            "B4_MEDIA_PUBLIC_BASE_URL",
          ].includes(property)
        ) {
          throw new Error(`dry run must not read ${property}`)
        }
        return undefined
      },
    },
  )
  const result = await uploadReadmeMedia({
    args: [],
    env,
    repoRoot: "/repo",
    async loadValidatedMedia() {
      validationCalls += 1
      return { pointer, manifest }
    },
    async readFile() {
      throw new Error("dry run must not read upload bodies")
    },
    async put() {
      throw new Error("dry run must not call put")
    },
    async fetch() {
      throw new Error("dry run must not call fetch")
    },
    async writeCatalog() {
      throw new Error("dry run must not write a catalog")
    },
    log(line) {
      lines.push(line)
    },
  })

  assert.equal(validationCalls, 1)
  assert.equal(result.applied, false)
  assert.equal(result.catalog, undefined)
  assert.match(lines[0], /DRY RUN.*no uploads.*no catalog/i)
  for (const [index, pathname] of EXPECTED_UPLOAD_PATHS.entries()) {
    assert.match(lines[index + 1], new RegExp(pathname.replaceAll(".", "\\.")))
    assert.match(lines[index + 1], /\/repo\/docs\/brand\/demo\/artifacts\/runs\/run-upload\/output/)
    assert.match(lines[index + 1], /<B4_MEDIA_PUBLIC_BASE_URL>/)
  }
})

test("apply rejects missing, partial, conflicting, or incorrectly bound credential modes", async () => {
  const { pointer, manifest } = validUploadFixture()
  let validationCalls = 0
  const options = {
    args: ["--apply"],
    repoRoot: "/repo",
    async loadValidatedMedia() {
      validationCalls += 1
      return { pointer, manifest }
    },
    log() {},
  }
  for (const [env, expected] of [
    [{}, /exactly one.*credential mode/i],
    [{ VERCEL_OIDC_TOKEN: "oidc-secret" }, /VERCEL_OIDC_TOKEN.*BLOB_STORE_ID/i],
    [{ BLOB_STORE_ID: AUTHORIZED_MEDIA_STORE_ID }, /VERCEL_OIDC_TOKEN.*BLOB_STORE_ID/i],
    [
      {
        VERCEL_OIDC_TOKEN: "oidc-secret",
        BLOB_STORE_ID: AUTHORIZED_MEDIA_STORE_ID,
        BLOB_READ_WRITE_TOKEN: "legacy-secret",
      },
      /exactly one.*credential mode|conflicting/i,
    ],
    [
      {
        VERCEL_OIDC_TOKEN: "oidc-secret",
        BLOB_STORE_ID: "9RQ8eZyGheVy0wOp",
        B4_MEDIA_PUBLIC_BASE_URL: AUTHORIZED_MEDIA_ORIGIN,
      },
      /BLOB_STORE_ID.*authorized B4.run media store/i,
    ],
    [
      {
        VERCEL_OIDC_TOKEN: "oidc-secret",
        BLOB_STORE_ID: `${AUTHORIZED_MEDIA_STORE_ID} `,
        B4_MEDIA_PUBLIC_BASE_URL: AUTHORIZED_MEDIA_ORIGIN,
      },
      /BLOB_STORE_ID.*authorized B4.run media store/i,
    ],
    [
      {
        VERCEL_OIDC_TOKEN: "oidc-secret",
        BLOB_STORE_ID: AUTHORIZED_MEDIA_STORE_ID,
        B4_MEDIA_PUBLIC_BASE_URL: "https://other.public.blob.vercel-storage.com",
      },
      /public base URL.*authorized.*store/i,
    ],
  ]) {
    await assert.rejects(uploadReadmeMedia({ ...options, env }), expected)
  }
  assert.equal(validationCalls, 0)
})

test("legacy credentials reject malformed or wrong-store tokens and a mismatched base before put", async () => {
  const { pointer, manifest } = validUploadFixture()
  let validationCalls = 0
  let puts = 0
  const options = {
    args: ["--apply"],
    repoRoot: "/repo",
    async loadValidatedMedia() {
      validationCalls += 1
      return { pointer, manifest }
    },
    async put() {
      puts += 1
    },
    log() {},
  }
  for (const [env, expected] of [
    [
      {
        BLOB_READ_WRITE_TOKEN: "not-a-vercel-blob-token",
        B4_MEDIA_PUBLIC_BASE_URL: AUTHORIZED_MEDIA_ORIGIN,
      },
      /BLOB_READ_WRITE_TOKEN.*canonical Vercel Blob/i,
    ],
    [
      {
        BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_wrongStore_secret",
        B4_MEDIA_PUBLIC_BASE_URL: AUTHORIZED_MEDIA_ORIGIN,
      },
      /BLOB_READ_WRITE_TOKEN.*authorized B4.run media store/i,
    ],
    [
      {
        BLOB_READ_WRITE_TOKEN: AUTHORIZED_LEGACY_TOKEN,
        B4_MEDIA_PUBLIC_BASE_URL: "https://other.public.blob.vercel-storage.com",
      },
      /public base URL.*authorized.*store/i,
    ],
  ]) {
    await assert.rejects(uploadReadmeMedia({ ...options, env }), expected)
  }
  assert.equal(validationCalls, 0)
  assert.equal(puts, 0)
})

test("credential values reject surrounding whitespace without leaking their trimmed secrets", async () => {
  const { pointer, manifest } = validUploadFixture()
  let validationCalls = 0
  let puts = 0
  const cases = [
    {
      env: {
        VERCEL_OIDC_TOKEN: " oidc-whitespace-secret ",
        BLOB_STORE_ID: AUTHORIZED_MEDIA_STORE_ID,
        B4_MEDIA_PUBLIC_BASE_URL: AUTHORIZED_MEDIA_ORIGIN,
      },
      secret: "oidc-whitespace-secret",
    },
    {
      env: {
        BLOB_READ_WRITE_TOKEN: ` ${AUTHORIZED_LEGACY_TOKEN} `,
        B4_MEDIA_PUBLIC_BASE_URL: AUTHORIZED_MEDIA_ORIGIN,
      },
      secret: AUTHORIZED_LEGACY_TOKEN,
    },
  ]
  for (const { env, secret } of cases) {
    let captured
    try {
      await uploadReadmeMedia({
        args: ["--apply"],
        env,
        repoRoot: "/repo",
        async loadValidatedMedia() {
          validationCalls += 1
          return { pointer, manifest }
        },
        async put() {
          puts += 1
        },
        log() {},
      })
    } catch (error) {
      captured = error
    }
    assert.match(captured.message, /credential.*surrounding whitespace/i)
    assert.doesNotMatch(inspectErrorSurface(captured), new RegExp(secret))
  }
  assert.equal(validationCalls, 0)
  assert.equal(puts, 0)
})

test("OIDC apply passes only the explicit authorized oidcToken and storeId to put", async () => {
  const { pointer, manifest } = validUploadFixture()
  const bodies = uploadBodies(manifest)
  const oidcToken = "short-lived-oidc-secret"
  const puts = []
  await uploadReadmeMedia({
    args: ["--apply"],
    env: {
      VERCEL_OIDC_TOKEN: oidcToken,
      BLOB_STORE_ID: AUTHORIZED_MEDIA_STORE_ID,
      B4_MEDIA_PUBLIC_BASE_URL: AUTHORIZED_MEDIA_ORIGIN,
    },
    repoRoot: "/repo",
    async loadValidatedMedia() {
      return validatedUploadMedia(pointer, manifest, bodies)
    },
    async readFile(path) {
      return bodies.get(path)
    },
    async put(pathname, _body, options) {
      puts.push({ pathname, options })
      return { url: `${AUTHORIZED_MEDIA_ORIGIN}/${pathname}` }
    },
    async fetch(url) {
      return response(200, url.endsWith(".mp4") ? "video/mp4" : "video/webm")
    },
    async writeCatalog() {},
    log(line) {
      assert.doesNotMatch(line, new RegExp(oidcToken))
    },
  })
  assert.equal(puts.length, 2)
  for (const { options } of puts) {
    assert.equal(options.oidcToken, oidcToken)
    assert.equal(options.storeId, AUTHORIZED_MEDIA_STORE_ID)
    assert.equal(Object.hasOwn(options, "token"), false)
  }
})

test("OIDC provider failures redact the credential from the full error surface", async () => {
  const { pointer, manifest } = validUploadFixture()
  const bodies = uploadBodies(manifest)
  const oidcToken = "provider-oidc-secret"
  let captured
  try {
    await uploadReadmeMedia({
      args: ["--apply"],
      env: {
        VERCEL_OIDC_TOKEN: oidcToken,
        BLOB_STORE_ID: AUTHORIZED_MEDIA_STORE_ID,
        B4_MEDIA_PUBLIC_BASE_URL: AUTHORIZED_MEDIA_ORIGIN,
      },
      repoRoot: "/repo",
      async loadValidatedMedia() {
        return validatedUploadMedia(pointer, manifest, bodies)
      },
      async readFile(path) {
        return bodies.get(path)
      },
      async put() {
        const error = new Error(`OIDC authorization failed: ${oidcToken}`)
        error.authorization = oidcToken
        throw error
      },
      log() {},
    })
  } catch (error) {
    captured = error
  }
  assert.equal(captured.cause, undefined)
  assert.match(captured.message, /OIDC authorization failed: <redacted>/)
  assert.doesNotMatch(captured.stack, new RegExp(oidcToken))
  assert.doesNotMatch(inspectErrorSurface(captured), new RegExp(oidcToken))
})

test("legacy apply remains compatible and requires an explicit safe public base", async () => {
  const { pointer, manifest } = validUploadFixture()
  const legacyToken = authorizedLegacyToken("topsecrettoken")
  const options = {
    args: ["--apply"],
    repoRoot: "/repo",
    async loadValidatedMedia() {
      return { pointer, manifest }
    },
    log() {},
  }
  await assert.rejects(uploadReadmeMedia({ ...options, env: {} }), /BLOB_READ_WRITE_TOKEN/)
  await assert.rejects(
    uploadReadmeMedia({
      ...options,
      env: { BLOB_READ_WRITE_TOKEN: legacyToken },
    }),
    (error) => {
      assert.match(error.message, /B4_MEDIA_PUBLIC_BASE_URL/)
      assert.doesNotMatch(error.message, new RegExp(legacyToken))
      return true
    },
  )
  await assert.rejects(
    uploadReadmeMedia({
      ...options,
      env: {
        BLOB_READ_WRITE_TOKEN: legacyToken,
        B4_MEDIA_PUBLIC_BASE_URL: "http://unsafe.example.com",
      },
    }),
    (error) => {
      assert.doesNotMatch(error.message, new RegExp(legacyToken))
      return /public base URL/i.test(error.message)
    },
  )
})

test("provider failures expose no token-bearing cause, stack, or serialized property", async () => {
  const { pointer, manifest } = validUploadFixture()
  const bodies = uploadBodies(manifest)
  const token = authorizedLegacyToken("providersecretwritetoken")
  let captured
  try {
    await uploadReadmeMedia({
      args: ["--apply"],
      env: {
        BLOB_READ_WRITE_TOKEN: token,
        B4_MEDIA_PUBLIC_BASE_URL: AUTHORIZED_MEDIA_ORIGIN,
      },
      repoRoot: "/repo",
      async loadValidatedMedia() {
        return validatedUploadMedia(pointer, manifest, bodies)
      },
      async readFile(path) {
        return bodies.get(path)
      },
      async put() {
        const providerError = new Error(`provider rejected Authorization: Bearer ${token}`)
        providerError.request = {
          headers: { authorization: `Bearer ${token}` },
        }
        throw providerError
      },
      async fetch() {
        throw new Error("fetch must not run after a failed put")
      },
      async writeCatalog() {
        throw new Error("catalog must not be written after a failed put")
      },
      log() {},
    })
  } catch (error) {
    captured = error
  }
  assert.ok(captured instanceof Error)
  assert.match(captured.message, /Upload did not converge at b4\/demo\/product-loop\.mp4/)
  assert.match(captured.message, /provider rejected Authorization: Bearer <redacted>/)
  assert.equal(captured.cause, undefined)
  assert.doesNotMatch(captured.stack, new RegExp(token))
  assert.doesNotMatch(inspectErrorSurface(captured), new RegExp(token))
})

test("upload preflights all bodies and hashes before the first put", async () => {
  const { pointer, manifest } = validUploadFixture()
  const bodies = uploadBodies(manifest)
  const events = []
  const putBodies = []
  const result = await uploadReadmeMedia({
    args: ["--apply"],
    env: {
      BLOB_READ_WRITE_TOKEN: AUTHORIZED_LEGACY_TOKEN,
      B4_MEDIA_PUBLIC_BASE_URL: AUTHORIZED_MEDIA_ORIGIN,
    },
    repoRoot: "/repo",
    async loadValidatedMedia() {
      return validatedUploadMedia(pointer, manifest, bodies)
    },
    async readFile(path) {
      events.push(`read:${path}`)
      return bodies.get(path)
    },
    async put(pathname, body) {
      events.push(`put:${pathname}`)
      putBodies.push(body)
      return {
        url: `${AUTHORIZED_MEDIA_ORIGIN}/${pathname}`,
      }
    },
    async fetch(url) {
      return response(200, url.endsWith(".mp4") ? "video/mp4" : "video/webm")
    },
    async writeCatalog() {},
    log() {},
  })

  assert.equal(
    events.slice(0, 2).every((event) => event.startsWith("read:")),
    true,
  )
  assert.equal(
    events.slice(2).every((event) => event.startsWith("put:")),
    true,
  )
  assert.equal(Object.isFrozen(result.plan), true)
  for (const [index, entry] of result.plan.entries()) {
    const expectedBody = bodies.get(entry.sourcePath)
    assert.equal(Object.isFrozen(entry), true)
    assert.equal(entry.body, expectedBody)
    assert.equal(putBodies[index], entry.body)
    assert.equal(entry.size, expectedBody.byteLength)
    assert.equal(entry.sha256, createHash("sha256").update(expectedBody).digest("hex"))
  }
})

test("a late preflight read failure performs zero puts", async () => {
  const { pointer, manifest } = validUploadFixture()
  const bodies = uploadBodies(manifest)
  let reads = 0
  let puts = 0
  await assert.rejects(
    uploadReadmeMedia({
      args: ["--apply"],
      env: {
        BLOB_READ_WRITE_TOKEN: AUTHORIZED_LEGACY_TOKEN,
        B4_MEDIA_PUBLIC_BASE_URL: AUTHORIZED_MEDIA_ORIGIN,
      },
      repoRoot: "/repo",
      async loadValidatedMedia() {
        return validatedUploadMedia(pointer, manifest, bodies)
      },
      async readFile(path) {
        reads += 1
        if (reads === 2) throw new Error("late local read failed")
        return bodies.get(path)
      },
      async put() {
        puts += 1
      },
      log() {},
    }),
    /late local read failed/,
  )
  assert.equal(reads, 2)
  assert.equal(puts, 0)
})

test("same-size video mutation fails the validation-time hash before any put", async () => {
  const { pointer, manifest } = validUploadFixture()
  const validatedBodies = uploadBodies(manifest)
  const mutatedBodies = new Map(validatedBodies)
  const sourcePath = manifest.clips["product-loop"].mp4
  const original = validatedBodies.get(sourcePath)
  const mutated = Buffer.from(original)
  mutated[0] ^= 0xff
  assert.equal(mutated.byteLength, original.byteLength)
  mutatedBodies.set(sourcePath, mutated)
  let puts = 0
  await assert.rejects(
    uploadReadmeMedia({
      args: ["--apply"],
      env: {
        BLOB_READ_WRITE_TOKEN: AUTHORIZED_LEGACY_TOKEN,
        B4_MEDIA_PUBLIC_BASE_URL: AUTHORIZED_MEDIA_ORIGIN,
      },
      repoRoot: "/repo",
      async loadValidatedMedia() {
        return validatedUploadMedia(pointer, manifest, validatedBodies)
      },
      async readFile(path) {
        return mutatedBodies.get(path)
      },
      async put() {
        puts += 1
      },
      log() {},
    }),
    /product-loop\.mp4.*SHA-256.*validation-time hash/i,
  )
  assert.equal(puts, 0)
})

test("partial provider failure reports safe convergence and a full replay succeeds", async () => {
  const { pointer, manifest } = validUploadFixture()
  const bodies = uploadBodies(manifest)
  const token = authorizedLegacyToken("convergencesecret")
  let writes = 0
  const firstPuts = []
  let firstError
  try {
    await uploadReadmeMedia({
      args: ["--apply"],
      env: {
        BLOB_READ_WRITE_TOKEN: token,
        B4_MEDIA_PUBLIC_BASE_URL: AUTHORIZED_MEDIA_ORIGIN,
      },
      repoRoot: "/repo",
      async loadValidatedMedia() {
        return validatedUploadMedia(pointer, manifest, bodies)
      },
      async readFile(path) {
        return bodies.get(path)
      },
      async put(pathname) {
        firstPuts.push(pathname)
        if (firstPuts.length === 2) {
          throw new Error(`provider failed ${token}`)
        }
        return {
          url: `${AUTHORIZED_MEDIA_ORIGIN}/${pathname}`,
        }
      },
      async writeCatalog() {
        writes += 1
      },
      log() {},
    })
  } catch (error) {
    firstError = error
  }
  assert.equal(writes, 0)
  assert.deepEqual(firstPuts, EXPECTED_UPLOAD_PATHS.slice(0, 2))
  assert.match(firstError.message, /confirmed completed stable paths: [^.]*product-loop\.mp4\./is)
  assert.match(
    firstError.message,
    /potentially completed stable path: b4\/demo\/product-loop\.webm\./is,
  )
  assert.match(firstError.message, /definitely pending stable paths: none\./is)
  assert.match(firstError.message, /full two-path.*idempotent.*replay/is)
  assert.doesNotMatch(inspectErrorSurface(firstError), new RegExp(token))
  assert.doesNotMatch(firstError.message, /rollback/i)

  const replayPuts = []
  let heads = 0
  await uploadReadmeMedia({
    args: ["--apply"],
    env: {
      BLOB_READ_WRITE_TOKEN: token,
      B4_MEDIA_PUBLIC_BASE_URL: AUTHORIZED_MEDIA_ORIGIN,
    },
    repoRoot: "/repo",
    async loadValidatedMedia() {
      return validatedUploadMedia(pointer, manifest, bodies)
    },
    async readFile(path) {
      return bodies.get(path)
    },
    async put(pathname, body, options) {
      replayPuts.push({ pathname, body, options })
      return {
        url: `${AUTHORIZED_MEDIA_ORIGIN}/${pathname}`,
      }
    },
    async fetch(url) {
      heads += 1
      return response(200, url.endsWith(".mp4") ? "video/mp4" : "video/webm")
    },
    async writeCatalog() {
      writes += 1
    },
    log() {},
  })
  assert.deepEqual(
    replayPuts.map(({ pathname }) => pathname),
    EXPECTED_UPLOAD_PATHS,
  )
  for (const put of replayPuts) {
    assert.equal(put.options.allowOverwrite, true)
    assert.equal(put.options.addRandomSuffix, false)
    assert.equal(
      put.body,
      bodies.get(
        manifest.clips[put.pathname.split("/")[2].split(".")[0]][
          put.pathname.endsWith(".mp4") ? "mp4" : "webm"
        ],
      ),
    )
  }
  assert.equal(heads, 2)
  assert.equal(writes, 1)
})

test("apply uses official stable put options and writes only after all HEAD checks", async () => {
  const { pointer, manifest } = validUploadFixture()
  const bodies = uploadBodies(manifest)
  const events = []
  const token = authorizedLegacyToken("privatewritetoken")
  const baseUrl = AUTHORIZED_MEDIA_ORIGIN
  const result = await uploadReadmeMedia({
    args: ["--apply"],
    env: {
      BLOB_READ_WRITE_TOKEN: token,
      B4_MEDIA_PUBLIC_BASE_URL: baseUrl,
    },
    repoRoot: "/repo",
    async loadValidatedMedia() {
      return validatedUploadMedia(pointer, manifest, bodies)
    },
    async readFile(path) {
      events.push({ type: "read", path })
      return bodies.get(path)
    },
    async put(pathname, body, options) {
      events.push({ type: "put", pathname, body, options })
      return { url: `${baseUrl}/${pathname}` }
    },
    async fetch(url, options) {
      events.push({ type: "head", url, options })
      return response(200, url.endsWith(".mp4") ? "video/mp4" : "video/webm")
    },
    async writeCatalog(catalog) {
      events.push({ type: "write", catalog })
    },
    log(line) {
      assert.doesNotMatch(line, new RegExp(token))
    },
  })

  const putEvents = events.filter(({ type }) => type === "put")
  assert.equal(putEvents.length, 2)
  for (const [index, event] of putEvents.entries()) {
    assert.equal(event.pathname, EXPECTED_UPLOAD_PATHS[index])
    assert.ok(Buffer.isBuffer(event.body))
    assert.ok(event.options.abortSignal instanceof AbortSignal)
    assert.deepEqual(
      { ...event.options, abortSignal: undefined },
      {
        access: "public",
        addRandomSuffix: false,
        allowOverwrite: true,
        contentType: event.pathname.endsWith(".mp4") ? "video/mp4" : "video/webm",
        token,
        abortSignal: undefined,
      },
    )
  }
  const headEvents = events.filter(({ type }) => type === "head")
  assert.equal(headEvents.length, 2)
  for (const event of headEvents) {
    assert.equal(event.options.method, "HEAD")
    assert.equal(event.options.redirect, "error")
    assert.ok(event.options.signal instanceof AbortSignal)
    assert.equal("headers" in event.options, false)
  }
  assert.equal(events.at(-1).type, "write")
  assert.deepEqual(result.catalog, events.at(-1).catalog)
  assert.equal(result.applied, true)
  assert.doesNotMatch(JSON.stringify(result.catalog), new RegExp(token))
})

test("returned URL mismatch reports the current mutation uncertainty and safe convergence", async () => {
  const { pointer, manifest } = validUploadFixture()
  const bodies = uploadBodies(manifest)
  const token = authorizedLegacyToken("mismatchsecret")
  let puts = 0
  let writes = 0
  let captured
  try {
    await uploadReadmeMedia({
      args: ["--apply"],
      env: {
        BLOB_READ_WRITE_TOKEN: token,
        B4_MEDIA_PUBLIC_BASE_URL: AUTHORIZED_MEDIA_ORIGIN,
      },
      repoRoot: "/repo",
      async loadValidatedMedia() {
        return validatedUploadMedia(pointer, manifest, bodies)
      },
      async readFile(path) {
        return bodies.get(path)
      },
      async put(pathname) {
        puts += 1
        return {
          url:
            puts === 2
              ? `https://other.example.com/${pathname}-${token}`
              : `${AUTHORIZED_MEDIA_ORIGIN}/${pathname}`,
        }
      },
      async fetch() {
        throw new Error("HEAD must wait for valid upload URLs")
      },
      async writeCatalog() {
        writes += 1
      },
      log() {},
    })
  } catch (error) {
    captured = error
  }
  assert.equal(puts, 2)
  assert.equal(writes, 0)
  assert.equal(captured.cause, undefined)
  assert.match(captured.message, /returned URL.*stable public URL/i)
  assert.match(captured.message, /confirmed completed stable paths: b4\/demo\/product-loop\.mp4\./is)
  assert.match(captured.message, /potentially completed stable path: b4\/demo\/product-loop\.webm\./is)
  assert.match(captured.message, /definitely pending stable paths: none\./is)
  assert.match(
    captured.message,
    /correct.*BLOB_READ_WRITE_TOKEN.*B4_MEDIA_PUBLIC_BASE_URL.*full two-path.*replay/is,
  )
  assert.match(captured.message, /catalog.*not written|catalog.*withheld/i)
  assert.doesNotMatch(inspectErrorSurface(captured), new RegExp(token))
})

test("non-timeout HEAD failure withholds the catalog and reports safe post-mutation convergence", async () => {
  const { pointer, manifest } = validUploadFixture()
  const bodies = uploadBodies(manifest)
  let writes = 0
  let headCalls = 0
  let captured
  try {
    await uploadReadmeMedia({
      args: ["--apply"],
      env: {
        BLOB_READ_WRITE_TOKEN: AUTHORIZED_LEGACY_TOKEN,
        B4_MEDIA_PUBLIC_BASE_URL: AUTHORIZED_MEDIA_ORIGIN,
      },
      repoRoot: "/repo",
      async loadValidatedMedia() {
        return validatedUploadMedia(pointer, manifest, bodies)
      },
      async readFile(path) {
        return bodies.get(path)
      },
      async put(pathname) {
        return {
          url: `${AUTHORIZED_MEDIA_ORIGIN}/${pathname}`,
        }
      },
      async fetch(url) {
        headCalls += 1
        return response(
          url.endsWith("product-loop.webm") ? 503 : 200,
          url.endsWith(".mp4") ? "video/mp4" : "video/webm",
        )
      },
      async writeCatalog() {
        writes += 1
      },
      log() {},
    })
  } catch (error) {
    captured = error
  }
  assert.equal(headCalls, 2)
  assert.equal(writes, 0)
  assert.match(captured.message, /product-loop\.webm.*200.*503/i)
  assert.match(captured.message, /both upload calls returned/i)
  assert.match(captured.message, /catalog.*not written|catalog.*withheld/i)
  assert.match(captured.message, /verification outcome.*uncertain.*product-loop\.webm/is)
  assert.match(captured.message, /full two-path.*replay|re-verif/is)
})

test("HEAD timeout after all puts preserves safe identity and post-mutation guidance", async () => {
  const { pointer, manifest } = validUploadFixture()
  const bodies = uploadBodies(manifest)
  const token = authorizedLegacyToken("headtimeoutsecret")
  let puts = 0
  let heads = 0
  let writes = 0
  let captured
  try {
    await uploadReadmeMedia({
      args: ["--apply"],
      env: {
        BLOB_READ_WRITE_TOKEN: token,
        B4_MEDIA_PUBLIC_BASE_URL: AUTHORIZED_MEDIA_ORIGIN,
      },
      timeoutMs: 5,
      repoRoot: "/repo",
      async loadValidatedMedia() {
        return validatedUploadMedia(pointer, manifest, bodies)
      },
      async readFile(path) {
        return bodies.get(path)
      },
      async put(pathname) {
        puts += 1
        return {
          url: `${AUTHORIZED_MEDIA_ORIGIN}/${pathname}`,
        }
      },
      async fetch(_url, options) {
        heads += 1
        return new Promise((_resolve, reject) => {
          options.signal.addEventListener("abort", () => reject(options.signal.reason), {
            once: true,
          })
        })
      },
      async writeCatalog() {
        writes += 1
      },
      log() {},
    })
  } catch (error) {
    captured = error
  }
  assert.equal(puts, 2)
  assert.equal(heads, 1)
  assert.equal(writes, 0)
  assert.equal(captured.code, "B4_MEDIA_REMOTE_TIMEOUT")
  assert.equal(captured.cause, undefined)
  assert.match(captured.message, /both upload calls returned/i)
  for (const pathname of EXPECTED_UPLOAD_PATHS) {
    assert.match(captured.message, new RegExp(pathname.replace(".", "\\.")))
  }
  assert.match(captured.message, /catalog.*not written|catalog.*withheld/i)
  assert.match(
    captured.message,
    /verification outcome.*uncertain.*https:\/\/9rq8ezyghevy0wop\.public\.blob\.vercel-storage\.com\/b4\/demo\/product-loop\.mp4/is,
  )
  assert.match(captured.message, /full two-path.*replay|re-verif/is)
  assert.doesNotMatch(inspectErrorSurface(captured), new RegExp(token))
})

test("HEAD abort after all puts preserves safe abort identity without a secret-bearing cause", async () => {
  const { pointer, manifest } = validUploadFixture()
  const bodies = uploadBodies(manifest)
  const token = authorizedLegacyToken("headabortsecret")
  let puts = 0
  let writes = 0
  let captured
  try {
    await uploadReadmeMedia({
      args: ["--apply"],
      env: {
        BLOB_READ_WRITE_TOKEN: token,
        B4_MEDIA_PUBLIC_BASE_URL: AUTHORIZED_MEDIA_ORIGIN,
      },
      repoRoot: "/repo",
      async loadValidatedMedia() {
        return validatedUploadMedia(pointer, manifest, bodies)
      },
      async readFile(path) {
        return bodies.get(path)
      },
      async put(pathname) {
        puts += 1
        return {
          url: `${AUTHORIZED_MEDIA_ORIGIN}/${pathname}`,
        }
      },
      async fetch() {
        const error = new Error(`provider abort ${token}`)
        error.name = "AbortError"
        throw error
      },
      async writeCatalog() {
        writes += 1
      },
      log() {},
    })
  } catch (error) {
    captured = error
  }
  assert.equal(puts, 2)
  assert.equal(writes, 0)
  assert.equal(captured.name, "AbortError")
  assert.equal(captured.code, "B4_MEDIA_REMOTE_ABORT")
  assert.equal(captured.cause, undefined)
  assert.match(captured.message, /both upload calls returned/i)
  assert.match(captured.message, /catalog.*not written|catalog.*withheld/i)
  assert.match(captured.message, /verification outcome.*uncertain/i)
  assert.match(captured.message, /full two-path.*replay|re-verif/is)
  assert.doesNotMatch(inspectErrorSurface(captured), new RegExp(token))
})

test("stalled put and HEAD operations abort at the bounded timeout", async () => {
  const { pointer, manifest } = validUploadFixture()
  const bodies = uploadBodies(manifest)
  let putSignal
  await assert.rejects(
    uploadReadmeMedia({
      args: ["--apply"],
      env: {
        BLOB_READ_WRITE_TOKEN: AUTHORIZED_LEGACY_TOKEN,
        B4_MEDIA_PUBLIC_BASE_URL: AUTHORIZED_MEDIA_ORIGIN,
      },
      timeoutMs: 5,
      repoRoot: "/repo",
      async loadValidatedMedia() {
        return validatedUploadMedia(pointer, manifest, bodies)
      },
      async readFile(path) {
        return bodies.get(path)
      },
      async put(_pathname, _body, options) {
        putSignal = options.abortSignal
        return new Promise((_resolve, reject) => {
          setTimeout(() => reject(new Error("put safety timeout")), 30)
          options.abortSignal?.addEventListener("abort", () => reject(options.abortSignal.reason), {
            once: true,
          })
        })
      },
      log() {},
    }),
    /put b4\/demo\/product-loop\.mp4 timed out after 5ms/,
  )
  assert.equal(putSignal.aborted, true)

  const catalog = buildDemoMediaCatalog({
    manifest,
    plan: createUploadPlan({
      repoRoot: "/repo",
      pointer,
      manifest,
      baseUrl: AUTHORIZED_MEDIA_ORIGIN,
    }),
  })
  let headSignal
  await assert.rejects(
    checkRemoteMedia({
      repoRoot: "/repo",
      timeoutMs: 5,
      async readFile() {
        return JSON.stringify(catalog)
      },
      async fetch(_url, options) {
        headSignal = options.signal
        return new Promise((_resolve, reject) => {
          setTimeout(() => reject(new Error("HEAD safety timeout")), 30)
          options.signal?.addEventListener("abort", () => reject(options.signal.reason), {
            once: true,
          })
        })
      },
      log() {},
    }),
    /HEAD productLoop\.mp4 timed out after 5ms/,
  )
  assert.equal(headSignal.aborted, true)
})

test("timeout after prior puts reports uncertainty and full idempotent convergence", async () => {
  const { pointer, manifest } = validUploadFixture()
  const bodies = uploadBodies(manifest)
  let puts = 0
  let writes = 0
  let captured
  try {
    await uploadReadmeMedia({
      args: ["--apply"],
      env: {
        BLOB_READ_WRITE_TOKEN: authorizedLegacyToken("timeoutsecret"),
        B4_MEDIA_PUBLIC_BASE_URL: AUTHORIZED_MEDIA_ORIGIN,
      },
      timeoutMs: 5,
      repoRoot: "/repo",
      async loadValidatedMedia() {
        return validatedUploadMedia(pointer, manifest, bodies)
      },
      async readFile(path) {
        return bodies.get(path)
      },
      async put(pathname, _body, options) {
        puts += 1
        if (puts < 2) {
          return {
            url: `${AUTHORIZED_MEDIA_ORIGIN}/${pathname}`,
          }
        }
        return new Promise((_resolve, reject) => {
          options.abortSignal.addEventListener("abort", () => reject(options.abortSignal.reason), {
            once: true,
          })
        })
      },
      async writeCatalog() {
        writes += 1
      },
      log() {},
    })
  } catch (error) {
    captured = error
  }
  assert.equal(puts, 2)
  assert.equal(writes, 0)
  assert.equal(captured.code, "B4_MEDIA_REMOTE_TIMEOUT")
  assert.equal(captured.cause, undefined)
  assert.match(captured.message, /confirmed completed stable paths: b4\/demo\/product-loop\.mp4\./is)
  assert.match(captured.message, /potentially completed stable path: b4\/demo\/product-loop\.webm\./is)
  assert.match(captured.message, /definitely pending stable paths: none\./is)
  assert.match(captured.message, /full two-path.*idempotent.*replay/is)
  assert.doesNotMatch(inspectErrorSurface(captured), /timeout-secret/)
})

test("bounded remote operation rejects a fired timeout after an ignoring operation resolves", async () => {
  let operationSignal
  await assert.rejects(
    runBoundedRemoteOperation({
      label: "late provider operation",
      timeoutMs: 5,
      async operation(signal) {
        operationSignal = signal
        await new Promise((resolve) => setTimeout(resolve, 20))
        return "late success"
      },
    }),
    (error) =>
      error.code === "B4_MEDIA_REMOTE_TIMEOUT" &&
      /late provider operation timed out after 5ms/.test(error.message),
  )
  assert.equal(operationSignal.aborted, true)
})

test("catalog entries contain exactly the six required fields", () => {
  const { pointer, manifest } = validUploadFixture()
  const plan = createUploadPlan({
    repoRoot: "/repo",
    pointer,
    manifest,
    baseUrl: AUTHORIZED_MEDIA_ORIGIN,
  })
  const catalog = buildDemoMediaCatalog({ manifest, plan })
  assert.deepEqual(Object.keys(catalog), ["productLoop"])
  for (const entry of Object.values(catalog)) {
    assert.deepEqual(Object.keys(entry).sort(), [
      "ariaLabel",
      "caption",
      "mp4",
      "poster",
      "transcript",
      "webm",
    ])
  }
  assert.deepEqual(validateDemoMediaCatalog(catalog), catalog)
  const missingTranscript = structuredClone(catalog)
  delete missingTranscript.productLoop.transcript
  assert.throws(() => validateDemoMediaCatalog(missingTranscript), /productLoop\.transcript.*required/i)
  const unexpectedField = structuredClone(catalog)
  unexpectedField.productLoop.extra = true
  assert.throws(
    () => validateDemoMediaCatalog(unexpectedField),
    /productLoop.*exactly.*ariaLabel.*transcript/i,
  )
})

test("the checked-in catalog is exactly what the uploader writes for the current caption", async () => {
  const { pointer, manifest } = validUploadFixture()
  const catalog = buildDemoMediaCatalog({
    manifest,
    plan: createUploadPlan({
      repoRoot: "/repo",
      pointer,
      manifest,
      baseUrl: AUTHORIZED_MEDIA_ORIGIN,
    }),
  })
  const checkedIn = JSON.parse(
    await readFile(join(import.meta.dirname, "../../../apps/web/app/lib/demo-media.json"), "utf8"),
  )
  assert.deepEqual(checkedIn, catalog)
  assert.equal(checkedIn.productLoop.caption, MEDIA_CAPTIONS["product-loop"])
  assert.equal(
    checkedIn.productLoop.transcript,
    "https://github.com/cacheplane/b4run/blob/main/docs/brand/demo/transcript.md#navlog-demo",
  )
  const transcript = await readFile(join(import.meta.dirname, "transcript.md"), "utf8")
  assert.match(transcript, /^## Navlog demo$/mu)
})

test("catalog media URLs require exact stable paths with no authority or URL suffix drift", () => {
  const { pointer, manifest } = validUploadFixture()
  const catalog = buildDemoMediaCatalog({
    manifest,
    plan: createUploadPlan({
      repoRoot: "/repo",
      pointer,
      manifest,
      baseUrl: AUTHORIZED_MEDIA_ORIGIN,
    }),
  })
  for (const [name, url, pattern] of [
    [
      "extra path prefix",
      "https://b4-media.public.blob.vercel-storage.com/extra/demo/product-loop.mp4",
      /productLoop\.mp4.*exact stable path/i,
    ],
    [
      "query suffix",
      "https://b4-media.public.blob.vercel-storage.com/demo/product-loop.mp4?unstable=1",
      /productLoop\.mp4.*query|exact stable path/i,
    ],
    [
      "fragment suffix",
      "https://b4-media.public.blob.vercel-storage.com/demo/product-loop.mp4#unstable",
      /productLoop\.mp4.*fragment|exact stable path/i,
    ],
    [
      "credentials",
      "https://user:secret@b4-media.public.blob.vercel-storage.com/demo/product-loop.mp4",
      /productLoop\.mp4.*credentials/i,
    ],
    [
      "nonstandard port",
      "https://b4-media.public.blob.vercel-storage.com:8443/demo/product-loop.mp4",
      /productLoop\.mp4.*port|same public origin/i,
    ],
    [
      "explicit default port",
      "https://b4-media.public.blob.vercel-storage.com:443/demo/product-loop.mp4",
      /productLoop\.mp4.*explicit port/i,
    ],
    [
      "leading whitespace",
      " https://b4-media.public.blob.vercel-storage.com/demo/product-loop.mp4",
      /productLoop\.mp4.*canonical/i,
    ],
    [
      "trailing whitespace",
      "https://b4-media.public.blob.vercel-storage.com/demo/product-loop.mp4 ",
      /productLoop\.mp4.*canonical/i,
    ],
    [
      "backslashes",
      "https://b4-media.public.blob.vercel-storage.com\\demo\\product-loop.mp4",
      /productLoop\.mp4.*canonical/i,
    ],
    [
      "uppercase host",
      "https://B4-MEDIA.public.blob.vercel-storage.com/demo/product-loop.mp4",
      /productLoop\.mp4.*canonical/i,
    ],
  ]) {
    const candidate = structuredClone(catalog)
    candidate.productLoop.mp4 = url
    assert.throws(() => validateDemoMediaCatalog(candidate), pattern, name)
  }
  for (const [name, noncanonicalHost] of [
    ["Unicode IDN", "éxample.com"],
    ["expanded IPv6", "[2001:0db8::1]"],
  ]) {
    const candidate = structuredClone(catalog)
    for (const entry of Object.values(candidate)) {
      entry.mp4 = entry.mp4.replace(new URL(AUTHORIZED_MEDIA_ORIGIN).host, noncanonicalHost)
      entry.webm = entry.webm.replace(new URL(AUTHORIZED_MEDIA_ORIGIN).host, noncanonicalHost)
    }
    assert.throws(() => validateDemoMediaCatalog(candidate), /canonical/i, name)
  }
  for (const canonicalHost of ["xn--xample-9ua.com", "[2001:db8::1]"]) {
    const candidate = structuredClone(catalog)
    for (const entry of Object.values(candidate)) {
      entry.mp4 = entry.mp4.replace(new URL(AUTHORIZED_MEDIA_ORIGIN).host, canonicalHost)
      entry.webm = entry.webm.replace(new URL(AUTHORIZED_MEDIA_ORIGIN).host, canonicalHost)
    }
    assert.doesNotThrow(() => validateDemoMediaCatalog(candidate))
  }
})

test("remote checker loads the checked-in catalog and HEAD-verifies every URL without a token", async () => {
  const { pointer, manifest } = validUploadFixture()
  const plan = createUploadPlan({
    repoRoot: "/repo",
    pointer,
    manifest,
    baseUrl: AUTHORIZED_MEDIA_ORIGIN,
  })
  const catalog = buildDemoMediaCatalog({ manifest, plan })
  const calls = []
  const lines = []
  const result = await checkRemoteMedia({
    repoRoot: "/repo",
    async readFile(path) {
      assert.equal(path, "/repo/apps/web/app/lib/demo-media.json")
      return JSON.stringify(catalog)
    },
    async fetch(url, options) {
      calls.push({ url, options })
      return response(200, url.endsWith(".mp4") ? "video/mp4" : "video/webm")
    },
    log(line) {
      lines.push(line)
    },
  })
  assert.deepEqual(result.catalog, catalog)
  assert.equal(calls.length, 2)
  for (const call of calls) {
    assert.equal(call.options.method, "HEAD")
    assert.equal(call.options.redirect, "error")
    assert.ok(call.options.signal instanceof AbortSignal)
    assert.equal("headers" in call.options, false)
  }
  assert.equal(lines.length, 2)
  assert.ok(lines.every((line) => line.startsWith("PASS remote:")))
})

test("remote checker fails for a missing URL, non-200 status, or wrong content type", async () => {
  const { pointer, manifest } = validUploadFixture()
  const catalog = buildDemoMediaCatalog({
    manifest,
    plan: createUploadPlan({
      repoRoot: "/repo",
      pointer,
      manifest,
      baseUrl: AUTHORIZED_MEDIA_ORIGIN,
    }),
  })
  for (const [name, mutate, fetch, pattern] of [
    [
      "missing URL",
      (value) => {
        value.productLoop.webm = ""
      },
      async () => response(200, "video/webm"),
      /productLoop\.webm.*HTTPS URL/i,
    ],
    [
      "non-200",
      () => {},
      async (url) =>
        response(
          url.endsWith("product-loop.mp4") ? 404 : 200,
          url.endsWith(".mp4") ? "video/mp4" : "video/webm",
        ),
      /productLoop\.mp4.*200.*404/i,
    ],
    [
      "wrong type",
      () => {},
      async (url) =>
        response(
          200,
          url.endsWith("product-loop.webm")
            ? "application/octet-stream"
            : url.endsWith(".mp4")
              ? "video/mp4"
              : "video/webm",
        ),
      /productLoop\.webm.*video\/webm.*application\/octet-stream/i,
    ],
  ]) {
    const candidate = structuredClone(catalog)
    mutate(candidate)
    await assert.rejects(
      checkRemoteMedia({
        repoRoot: "/repo",
        async readFile() {
          return JSON.stringify(candidate)
        },
        fetch,
        log() {},
      }),
      pattern,
      name,
    )
  }
})

test("media checker CLI requires exactly one local or remote mode", () => {
  assert.deepEqual(parseMediaCheckArguments(["--", "--remote"]), {
    remote: true,
  })
  assert.deepEqual(parseMediaCheckArguments(["--local"]), { local: true })
  for (const args of [[], ["--local", "--remote"], ["--remote", "--remote"]]) {
    assert.throws(() => parseMediaCheckArguments(args), /Usage:.*--local.*--remote/)
  }
})

test("catalog writer removes its temporary path after real write and rename failures", async () => {
  const root = await mkdtemp(join(tmpdir(), "b4-demo-catalog-atomic-"))
  try {
    const target = join(root, "apps/web/app/lib/demo-media.json")
    const temporary = `${target}.tmp`
    const parent = join(root, "apps/web/app/lib")
    await mkdir(parent, { recursive: true })
    const outsideDirectory = join(root, "outside-directory")
    await mkdir(outsideDirectory)
    await symlink(outsideDirectory, temporary)
    await assert.rejects(
      writeDemoMediaCatalog({ safe: true }, { repoRoot: root }),
      /EISDIR|illegal operation|directory/i,
    )
    await assert.rejects(lstat(temporary), /ENOENT/)
    assert.equal((await lstat(outsideDirectory)).isDirectory(), true)
    await mkdir(target)
    await assert.rejects(
      writeDemoMediaCatalog({ safe: true }, { repoRoot: root }),
      /EISDIR|ENOTEMPTY|directory/i,
    )
    await assert.rejects(lstat(temporary), /ENOENT/)
    assert.equal((await lstat(target)).isDirectory(), true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// Take 2: the deterministic scenario and the AWC stub.
//
// The template's own TypeScript (tools, lib and the web's parsers) runs here
// through tsx, so the fixtures are checked against the code the generated app
// runs rather than against a copy of it.

const TEMPLATE_ROOT = fileURLToPath(
  new URL("../../../packages/devkit/templates/app-navlog/", import.meta.url),
)
const importTemplate = (relative) =>
  tsImport(pathToFileURL(join(TEMPLATE_ROOT, relative)).href, import.meta.url)

// Clock times either side of 1400Z, across a month and a year boundary, and
// through the early-UTC hours where the FB product choice is easiest to get wrong.
const SCENARIO_NOWS = [
  "2026-10-08T00:30:00.000Z",
  "2026-10-08T03:00:00.000Z",
  "2026-10-08T06:30:00.000Z",
  "2026-10-08T07:50:00.000Z",
  "2026-10-07T13:10:00.000Z",
  "2026-10-07T14:00:00.000Z",
  "2026-10-07T15:20:00.000Z",
  "2026-10-31T23:59:00.000Z",
  "2026-12-31T22:45:00.000Z",
].map((iso) => Date.parse(iso))

/** The props of the first `name` component in a structured answer. */
function briefProps(answer, name) {
  const node = JSON.parse(answer).ui.find((entry) => Object.hasOwn(entry, name))
  assert.ok(node, `the answer has a ${name}`)
  return node[name].props
}

/** The JSON Schema keywords `jsonSchemaErrors` understands. */
const BRIEF_SCHEMA_KEYWORDS = new Set([
  "$schema",
  "$defs",
  "description",
  "type",
  "enum",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "anyOf",
  "$ref",
])

/**
 * Where `value` breaks `root`, one `<path>: <rule>` line each; empty when it
 * matches. It understands only what the brief kit emits for OpenAI strict
 * structured output (`brief-schema.json`): `type`, `enum`, `properties` with
 * `required` and `additionalProperties: false`, `items`, `anyOf` and `$ref`
 * into the root's `$defs`. Any other keyword is reported as an error, so a kit
 * change this cannot judge fails rather than passing unchecked.
 */
function jsonSchemaErrors(root, value) {
  const typeOf = (v) => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v)
  const check = (schema, v, path) => {
    const unknown = Object.keys(schema).filter((key) => !BRIEF_SCHEMA_KEYWORDS.has(key))
    if (unknown.length > 0) return [`${path}: unsupported keywords ${unknown.join(", ")}`]
    if (schema.$ref !== undefined) {
      const target = root.$defs?.[schema.$ref.replace(/^#\/\$defs\//, "")]
      return target === undefined ? [`${path}: unresolved ${schema.$ref}`] : check(target, v, path)
    }
    if (schema.anyOf !== undefined) {
      return schema.anyOf.some((option) => check(option, v, path).length === 0)
        ? []
        : [`${path}: matches no anyOf branch`]
    }
    if (schema.type !== undefined && typeOf(v) !== schema.type) {
      return [`${path}: expected ${schema.type}, got ${typeOf(v)}`]
    }
    if (schema.enum !== undefined && !schema.enum.includes(v)) {
      return [`${path}: ${JSON.stringify(v)} is not one of ${schema.enum.join(", ")}`]
    }
    if (schema.type === "array") {
      return v.flatMap((item, index) => check(schema.items ?? {}, item, `${path}[${index}]`))
    }
    if (schema.type !== "object") return []
    const properties = schema.properties ?? {}
    const errors = (schema.required ?? [])
      .filter((key) => !Object.hasOwn(v, key))
      .map((key) => `${path}.${key}: required`)
    for (const [key, item] of Object.entries(v)) {
      if (properties[key] !== undefined) errors.push(...check(properties[key], item, `${path}.${key}`))
      else if (schema.additionalProperties === false) errors.push(`${path}.${key}: not allowed`)
    }
    return errors
  }
  return check(root, value, "$")
}

/** The scripted fixtures grouped by the thread (first user message) they answer. */
function fixtureGroups(fixtures) {
  const groups = new Map()
  for (const fixture of fixtures) {
    const key = fixture.match.userMessage
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(fixture)
  }
  return groups
}

const toolCallOf = (fixture) => {
  const calls = fixture.response.toolCalls
  assert.equal(calls?.length, 1, "each scripted step makes exactly one tool call")
  return calls[0]
}

function assertScriptedThread(steps, expectedTools) {
  assert.equal(steps.length, expectedTools.length + 1)
  steps.forEach((fixture, index) => {
    assert.equal(fixture.match.turnIndex, index)
    assert.equal(fixture.match.hasToolResult, index > 0)
  })
  assert.deepEqual(
    steps.slice(0, -1).map((fixture) => toolCallOf(fixture).name),
    expectedTools,
  )
  const reply = steps.at(-1).response.content
  assert.equal(typeof reply, "string")
  return { calls: steps.slice(0, -1).map(toolCallOf), reply }
}

test("demoScenario resolves 1400Z exactly as the template's resolveDeparture does", async () => {
  const { parseUtcInstant } = await importTemplate("server/src/lib/fpl.ts")
  for (const now of SCENARIO_NOWS) {
    const scenario = demoScenario({ now })
    const expected = parseUtcInstant("1400Z", () => now)
    assert.equal(scenario.departureUtc, expected.toISOString())
    assert.equal(
      scenario.hoursAhead,
      Math.round(((expected.getTime() - now) / 3_600_000) * 10) / 10,
    )
  }
  // The live tool reads the wall clock; it agrees with a scenario built now.
  const { default: resolveDeparture } = await importTemplate("server/src/tools/resolveDeparture.ts")
  const before = Date.now()
  const live = await resolveDeparture({ departure: "1400Z" }, {})
  assert.equal(live.departureUtc, demoScenario({ now: before }).departureUtc)
})

test("the parent's turn 1 follows the route's order and hands the performance child its own thread", () => {
  for (const now of SCENARIO_NOWS) {
    const scenario = demoScenario({ now })
    const groups = fixtureGroups(scenario.fixtures)
    // No weather thread: computeNavlog computes the weather facts.
    assert.deepEqual([...groups.keys()], [DEMO_PROMPT, DEMO_FILE_PROMPT, scenario.performanceInput])
    const { calls, reply } = assertScriptedThread(groups.get(DEMO_PROMPT), [
      "readDoc",
      "recall",
      "resolveDeparture",
      "writeTodos",
      "lookupAirport",
      "lookupAirport",
      "task",
      "computeNavlog",
      "remember",
    ])
    assert.deepEqual(scenario.planTools, calls.map((call) => call.name))
    assert.equal(reply, scenario.planAnswer)
    const args = calls.map((call) => call.arguments)
    // Step 1: the aircraft baseline and the pilot's recalled overrides.
    assert.deepEqual(args[0], { path: "aircraft/c172n.md" })
    assert.deepEqual(args[1], { query: "pilot aircraft overrides and preferences" })
    assert.deepEqual(args[2], { departure: "1400Z" })
    assert.deepEqual(args[3], { todos: scenario.todos })
    assert.ok(scenario.todos.length >= 3)
    for (const todo of scenario.todos) {
      assert.ok(["pending", "in_progress", "completed"].includes(todo.status))
      assert.equal(typeof todo.content, "string")
    }
    assert.deepEqual(args[4], { id: "KSTP" })
    assert.deepEqual(args[5], { id: "KRST" })
    // aimock matches a child's turns by its first user message, which is the task input verbatim.
    assert.deepEqual(args[6], { subagent: "performance", input: scenario.performanceInput })
    // computeNavlog takes identifiers and the pilot's choices, never a number
    // another tool returned: no coordinates, no elevations, no winds.
    assert.deepEqual(args[7], {
      aircraft: { tailNumber: "N738ZU", cruiseRpm: 2400, usableFuelGal: 50 },
      altitudeFt: 4500,
      departureTimeUtc: "1400Z",
      waypoints: [
        { id: "KSTP", kind: "airport" },
        { id: "KRST", kind: "airport" },
      ],
      stations: [],
    })
    assert.deepEqual(args[8], scenario.memory)
  }
})

test("the scripted step 1 and todos are the template route's own", async () => {
  const route = await readFile(join(TEMPLATE_ROOT, "server/src/app/navlog/index.ts"), "utf8")
  const [baseline, recall] = DEMO_SCENARIO.fixtures
    .filter((fixture) => fixture.match.userMessage === DEMO_PROMPT)
    .slice(0, 2)
    .map((fixture) => toolCallOf(fixture).arguments)
  assert.ok(route.includes(`readDoc({ path: "${baseline.path}" })`), "route reads the baseline")
  assert.ok(route.includes(`recall({ query: "${recall.query}" })`), "route recalls with the query")
  const plan = await readFile(join(TEMPLATE_ROOT, "server/src/app/navlog/plan.md"), "utf8")
  const seeded = [...plan.matchAll(/^- \[ \] (.+)$/gm)].map((match) => match[1])
  assert.deepEqual(
    DEMO_SCENARIO.todos.map((todo) => todo.content),
    seeded,
  )
})

test("the remember call matches the route's memory schema and states a fact the prompt gives", async () => {
  const memorySource = await readFile(join(TEMPLATE_ROOT, "server/src/app/navlog/memory.ts"), "utf8")
  const schemaKeys = [...memorySource.matchAll(/^\s{4}(\w+): z\.string\(\)/gm)].map((m) => m[1])
  assert.deepEqual(schemaKeys, ["subject", "predicate", "value"])
  const { data, content } = DEMO_SCENARIO.memory
  assert.deepEqual(Object.keys(data), schemaKeys)
  for (const value of Object.values(data)) assert.equal(typeof value, "string")
  assert.deepEqual(Object.keys(DEMO_SCENARIO.memory), ["data", "content"])
  // The memory panel lists the candidate by its content.
  assert.ok(content.length > 0 && content.length <= 80)
  assert.match(content, /N738ZU/)
  assert.match(DEMO_PROMPT, /N738ZU has long-range tanks/)
})

test("the performance child briefs from its own tool and turn 2 files the computed plan", () => {
  for (const now of SCENARIO_NOWS) {
    const scenario = demoScenario({ now })
    const groups = fixtureGroups(scenario.fixtures)
    assert.ok(scenario.windsForecastHours >= 6 && scenario.windsForecastHours <= 24)

    const performance = assertScriptedThread(groups.get(scenario.performanceInput), ["readDoc"])
    assert.deepEqual(performance.calls[0].arguments, { path: "poh/cruise-performance.md" })
    assert.equal(performance.reply, scenario.performanceBrief)

    const filing = assertScriptedThread(groups.get(DEMO_FILE_PROMPT), ["fileFlightPlan"])
    assert.deepEqual(filing.calls[0].arguments, { navlogId: scenario.navlogId })
    assert.equal(filing.reply, scenario.filedAnswer)
    assert.deepEqual(scenario.fileTools, ["fileFlightPlan"])
  }
})

test("the navlog numbers and flight plan are what the template's computeNavlog returns", async () => {
  const { computeNavlog } = await importTemplate("server/src/lib/navlog.ts")
  const { formatFplMessage } = await importTemplate("server/src/lib/fpl.ts")
  const { navlogIdOf } = await importTemplate("server/src/lib/thread-navlogs.ts")
  for (const now of SCENARIO_NOWS) {
    const scenario = demoScenario({ now })
    // The navlog core on the forecast's winds, as the tool's last pass flies
    // it (the real tool against the stub is checked below).
    const { stations: _stations, ...route } = scenario.navlogInput
    const legWinds = scenario.forecast.winds.map(({ dirDegTrue, speedKt }) => ({ dirDegTrue, speedKt }))
    const navlog = computeNavlog(
      { ...route, waypoints: scenario.waypoints, winds: legWinds },
      () => now,
    )
    assert.deepEqual(scenario.flightPlan, navlog.flightPlan)
    assert.equal(scenario.navlogId, navlogIdOf(navlog))
    assert.equal(navlog.departureTimeUtc, scenario.departureUtc)
    assert.deepEqual(scenario.navlog.totals, navlog.totals)
    assert.deepEqual(
      scenario.navlog.legs,
      navlog.legs.map((leg) => ({
        segment: leg.segment,
        magneticHeading: leg.magneticHeading,
        groundspeedKt: leg.groundspeedKt,
        distanceNm: leg.distanceNm,
        eteMin: leg.eteMin,
        fuelGal: leg.fuelGal,
      })),
    )
    assert.equal(scenario.etaUtc, navlog.legs.at(-1).etaUtc)
    assert.equal(scenario.navlog.tasKt, navlog.aircraft.tasKt)
    assert.equal(scenario.navlog.gph, navlog.aircraft.gph)
    // The performance subagent quotes the same cruise row the code computes with.
    assert.match(scenario.performanceBrief, new RegExp(`about ${Math.round(navlog.aircraft.tasKt)} KTAS`))
    assert.match(scenario.performanceBrief, new RegExp(`${navlog.aircraft.gph.toFixed(1)} GPH`))
    // The brief quotes the code's numbers, never their own.
    const answer = scenario.planAnswer
    const hMm = (min) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`
    const numbers = briefProps(answer, "KeyNumbers").items.map((item) => [
      item.label,
      item.value,
      item.unit,
    ])
    assert.deepEqual(numbers, [
      ["Distance", String(navlog.totals.distanceNm), "nm"],
      ["ETE (takeoff to landing)", hMm(navlog.totals.eteMin), null],
      [
        "Fuel burned (includes 1.1 gal for start, taxi and takeoff)",
        navlog.totals.fuelGal.toFixed(1),
        "gal",
      ],
      ["Fuel at landing", navlog.totals.fuelRemainingGal.toFixed(1), "gal"],
      [`Reserve at 2400 RPM, ${navlog.aircraft.gph.toFixed(1)} GPH`, hMm(navlog.totals.reserveMin), null],
    ])
    const eta = navlog.legs.at(-1).etaUtc.slice(11, 16).replace(":", "")
    assert.match(briefProps(answer, "BottomLine").reason, new RegExp(`${eta}Z ETA`))
    // The filed reply reads the items the tool records.
    assert.ok(formatFplMessage(navlog.flightPlan).includes(`-${navlog.flightPlan.item15}`))
    assert.ok(scenario.filedAnswerText.includes(navlog.flightPlan.item15))
    assert.ok(scenario.filedAnswerText.includes(navlog.flightPlan.item16))
  }
})

test("the scripted planning brief renders in the verdict card and the chat", async () => {
  const { resolveVerdict } = await importTemplate("web/app/lib/verdict.ts")
  const { isStructuredAnswer, parseBriefAnswer, readBottomLine } = await importTemplate(
    "web/app/brief/parse.ts",
  )
  const { briefPlainText } = await importTemplate("web/app/brief/plain-text.ts")
  const briefSchema = JSON.parse(
    await readFile(join(TEMPLATE_ROOT, "server/src/app/navlog/evals/brief-schema.json"), "utf8"),
  )
  for (const now of SCENARIO_NOWS) {
    const scenario = demoScenario({ now })
    // The planner's GO stands on the computed GO floor: nothing is raised.
    const verdict = resolveVerdict({ forecast: scenario.forecast, answer: scenario.planAnswer })
    assert.equal(verdict.level, "GO")
    assert.equal(verdict.raisedFrom, undefined)

    // Both answers are structured, as live runs answer under the brief kit's
    // response schema: each matches the schema the web client sends, and the
    // app reads it as structured (the sheet's Brief tab renders only those).
    for (const answer of [scenario.planAnswer, scenario.filedAnswer]) {
      assert.deepEqual(jsonSchemaErrors(briefSchema, JSON.parse(answer)), [])
      assert.ok(isStructuredAnswer(answer))
      assert.notEqual(parseBriefAnswer(answer), null)
    }
    // The planning answer is in the route's order of components, and its
    // bottom line is read the way the verdict card reads it: whole, and while
    // the rest of the answer still streams.
    assert.deepEqual(
      JSON.parse(scenario.planAnswer).ui.map((node) => Object.keys(node)[0]),
      ["BottomLine", "RouteSummary", "WatchFor", "KeyNumbers", "Assumptions", "Citations", "Prose"],
    )
    assert.equal(readBottomLine(scenario.planAnswer)?.level, "GO")
    const streamed = scenario.planAnswer.slice(0, scenario.planAnswer.indexOf('"RouteSummary"'))
    assert.equal(readBottomLine(streamed)?.level, "GO")
    const route = briefProps(scenario.planAnswer, "RouteSummary")
    assert.deepEqual(
      [route.from, route.to, route.via, route.altitudeFt],
      ["KSTP", "KRST", [], 4500],
    )
    assert.equal(route.departureUtc, `${scenario.departureUtc.slice(0, 10)} 1400Z`)
    assert.deepEqual(briefProps(scenario.planAnswer, "WatchFor").items, [])
    // Every claim cites a listed source, every source is cited, and the ids
    // run in first-cited order, as the route asks.
    const citations = briefProps(scenario.planAnswer, "Citations").items
    const cited = JSON.parse(scenario.planAnswer)
      .ui.flatMap((node) => {
        const props = Object.values(node)[0].props
        return [props, ...(Array.isArray(props.items) ? props.items : [])]
      })
      .flatMap((props) => props.cite ?? [])
    assert.deepEqual(
      [...new Set(cited)],
      citations.map((item) => item.id),
    )
    assert.deepEqual(
      citations.map((item) => item.id),
      citations.map((_, index) => `c${index + 1}`),
    )
    assert.ok(
      citations.some(
        (item) => item.source === "poh/cruise-performance.md" && item.locator === "Figure 5-7",
      ),
    )
    // The METARs are cited by the observation time the stub serves.
    const observed = new Date(demoAwcData(now).metars.KRST.obsTime * 1000)
    const metarTime = `${observed.toISOString().slice(11, 16).replace(":", "")}Z`
    for (const id of ["KSTP", "KRST"]) {
      assert.ok(citations.some((item) => item.source === `METAR ${id}` && item.locator === metarTime))
    }

    // What a reader gets: the answer as the chat's Copy turns it into text.
    const text = briefPlainText(scenario.planAnswer)
    assert.match(text, /^Bottom line: GO\. /)
    assert.match(text, /^Watch for: nothing during the flight$/m)
    assert.ok(text.split(/\s+/).length < 180)
    // The eval's guards on a planning answer.
    for (const pattern of [/\brecall\(/, /\[(completed|pending|in_progress)\]/, /reports\//, /engine-on/i]) {
      assert.doesNotMatch(text, pattern)
    }
    const assumptions = briefProps(scenario.planAnswer, "Assumptions").items
    assert.ok(assumptions.some((item) => item.statement === `Departure ${scenario.departureLabel}`))
    assert.ok(assumptions.some((item) => /^1 person on board assumed/.test(item.statement)))
    // Assumptions never name a file: "the aircraft baseline", not its path.
    for (const item of assumptions) assert.doesNotMatch(item.statement, /\.md\b|\//)
    // The chat shows the closing Prose verbatim; the capture waits for it.
    assert.deepEqual(briefProps(scenario.planAnswer, "Prose"), {
      markdown: scenario.planAnswerText,
    })
    assert.match(scenario.planAnswerText, /file the plan/)

    // The filing confirmation is a single Prose; its markdown is the chat's text.
    assert.deepEqual(JSON.parse(scenario.filedAnswer), {
      ui: [{ Prose: { props: { markdown: scenario.filedAnswerText } } }],
    })
    const filed = scenario.filedAnswerText.split("\n")
    assert.ok(filed.length >= 2 && filed.length <= 4)
    assert.match(filed[0], /^Recorded the flight plan for N738ZU KSTP→KRST, departing 1400Z /)
    assert.match(scenario.filedAnswerText, /does not transmit to Flight Service/)
    assert.ok(scenario.filedAnswerText.includes(scenario.departureLabel))
  }
})

/** GET a stub path and return status, content type and body. */
async function getStub(baseUrl, path) {
  const response = await fetch(`${baseUrl}/${path}`)
  return {
    status: response.status,
    type: response.headers.get("content-type") ?? "",
    body: await response.text(),
  }
}

async function portIsFree(port) {
  return new Promise((resolve) => {
    const server = createNetServer()
    server.once("error", () => resolve(false))
    server.listen({ host: "127.0.0.1", port, exclusive: true }, () => server.close(() => resolve(true)))
  })
}

test("the AWC stub answers every endpoint over loopback, counts hits and frees its port", async () => {
  const now = Date.parse("2026-10-07T15:20:00Z")
  let asked = 0
  const stub = await startAwcStub({
    now,
    getPort: async () => {
      asked += 1
      return getAvailableLoopbackPort()
    },
  })
  const port = Number(new URL(stub.baseUrl).port)
  try {
    assert.equal(asked, 1)
    assert.match(stub.baseUrl, /^http:\/\/127\.0\.0\.1:\d+$/)
    assert.deepEqual(stub.hits, { airport: 0, metar: 0, taf: 0, windtemp: 0, gairmet: 0, airsigmet: 0 })

    const airport = await getStub(stub.baseUrl, "airport?ids=KSTP&format=json")
    assert.equal(airport.status, 200)
    assert.match(airport.type, /^application\/json/)
    const [kstp] = JSON.parse(airport.body)
    assert.equal(kstp.icaoId, "KSTP")
    assert.equal(kstp.elev, 215)

    const metar = await getStub(stub.baseUrl, "metar?ids=KSTP%2CKRST&format=json")
    assert.equal(metar.status, 200)
    assert.match(metar.type, /^application\/json/)
    assert.deepEqual(
      JSON.parse(metar.body).map((record) => [record.icaoId, record.fltCat, record.wdir, record.wspd]),
      [
        ["KSTP", "VFR", 320, 8],
        ["KRST", "VFR", 320, 8],
      ],
    )

    const taf = await getStub(stub.baseUrl, "taf?ids=KRST&format=json")
    assert.equal(taf.status, 200)
    assert.deepEqual(JSON.parse(taf.body).map((record) => record.icaoId), ["KRST"])

    const windtemp = await getStub(stub.baseUrl, "windtemp?region=all&level=low&fcst=06")
    assert.equal(windtemp.status, 200)
    assert.match(windtemp.type, /^text\/plain/)
    assert.match(windtemp.body, /^FT {2}3000 {4}6000/m)
    assert.match(windtemp.body, /^MSP 3220 3220\+05 /m)

    for (const product of ["gairmet", "airsigmet"]) {
      const advisories = await getStub(stub.baseUrl, `${product}?format=json`)
      assert.equal(advisories.status, 200)
      assert.match(advisories.type, /^application\/json/)
      assert.deepEqual(JSON.parse(advisories.body), [])
    }

    // An id the stub does not know matches nothing, as AWC answers.
    assert.equal((await getStub(stub.baseUrl, "metar?ids=KXXX&format=json")).status, 204)

    const unknown = await getStub(stub.baseUrl, "pirep?format=json")
    assert.equal(unknown.status, 404)
    assert.match(unknown.body, /AWC stub: no endpoint \/pirep/)
    const noFormat = await getStub(stub.baseUrl, "metar?ids=KSTP")
    assert.equal(noFormat.status, 400)
    assert.match(noFormat.body, /format=json/)
    const badRegion = await getStub(stub.baseUrl, "windtemp?region=bos&level=low&fcst=06")
    assert.equal(badRegion.status, 400)
    assert.match(badRegion.body, /region/)

    // A request the stub refuses (400) is not a hit: hits count what it served.
    assert.deepEqual(stub.hits, { airport: 1, metar: 2, taf: 1, windtemp: 1, gairmet: 1, airsigmet: 1 })
  } finally {
    await stub.close()
  }
  assert.equal(await portIsFree(port), true)
  // The stub has no clock of its own: it serves the scenario's.
  await assert.rejects(startAwcStub({}), /needs \{ now \}/)
  await assert.rejects(startAwcStub(), /needs \{ now \}/)
  // Without getPort the stub takes any free loopback port.
  const anyPort = await startAwcStub({ now })
  try {
    assert.match(anyPort.baseUrl, /^http:\/\/127\.0\.0\.1:\d+$/)
  } finally {
    await anyPort.close()
  }
})

test("the template's real tools parse the stub and agree with every scripted call and brief", async () => {
  const now = Date.now()
  const scenario = demoScenario({ now })
  const stub = await startAwcStub({ now })
  // The tools' shared AWC client reads B4_AWC_BASE_URL when its module loads;
  // set only for this test's imports, so no turbo task depends on it.
  const awcBaseUrlVariable = "B4_AWC_BASE_URL"
  const previous = process.env[awcBaseUrlVariable]
  let tools
  process.env[awcBaseUrlVariable] = stub.baseUrl
  try {
    // One module namespace for every tool, as in the server: computeNavlog keeps
    // each thread's navlogs in a module, and fileFlightPlan reads them there.
    tools = register({ namespace: "template-tools" })
    const tool = async (name) =>
      (
        await tools.import(
          pathToFileURL(join(TEMPLATE_ROOT, `server/src/tools/${name}.ts`)).href,
          import.meta.url,
        )
      ).default
    const written = new Map()
    const ctx = {
      signal: new AbortController().signal,
      threadId: "demo-thread",
      fs: {
        async readFile(path) {
          return readFile(join(TEMPLATE_ROOT, "server/workspace", path), "utf8")
        },
        async writeFile(path, content) {
          written.set(path, content)
        },
      },
    }
    const groups = fixtureGroups(scenario.fixtures)
    const callsOf = (key) => groups.get(key).filter((f) => f.response.toolCalls).map(toolCallOf)
    const results = new Map()
    const run = async (call) => {
      const output = await (await tool(call.name))(call.arguments, ctx)
      results.set(call.id, output)
      return output
    }

    // The parent's own tools (the runtime's built-ins aside).
    const parentCalls = callsOf(DEMO_PROMPT)
    const byName = (name) => parentCalls.filter((call) => call.name === name)
    const resolved = await run(byName("resolveDeparture")[0])
    assert.equal(resolved.departureUtc, scenario.departureUtc)
    const airports = []
    for (const call of byName("lookupAirport")) airports.push(await run(call))
    assert.deepEqual(
      airports.map(({ id, lat, lon, elevationFt, magneticVariationDeg }) => ({
        id,
        kind: "airport",
        lat,
        lon,
        elevationFt,
        magneticVariationDeg,
      })),
      scenario.waypoints.map(({ id, kind, lat, lon, elevationFt, magneticVariationDeg }) => ({
        id,
        kind,
        lat,
        lon,
        elevationFt,
        magneticVariationDeg,
      })),
    )
    // computeNavlog computes the navlog and its weather facts from the stub:
    // the scenario's numbers, and the forecast the scripted brief narrates.
    const navlog = await run(byName("computeNavlog")[0])
    assert.deepEqual(navlog.flightPlan, scenario.flightPlan)
    assert.equal(navlog.navlogId, scenario.navlogId)
    assert.match(written.get("reports/KSTP-KRST.md"), /^# KSTP to KRST\n/)
    assert.deepEqual(navlog.totals, scenario.navlog.totals)
    assert.deepEqual(forecastFacts(navlog.forecast), scenario.forecast)
    const data = demoAwcData(now)
    for (const airport of navlog.forecast.airports) {
      assert.equal(airport.metar.raw, data.metars[airport.id].rawOb)
      assert.equal(airport.taf.raw, data.tafs[airport.id].rawTAF)
    }
    // Every weather product the brief cites is one the forecast names.
    const citations = briefProps(scenario.planAnswer, "Citations").items
    const named = navlog.forecast.airports.flatMap((airport) => [`METAR ${airport.id}`, `TAF ${airport.id}`])
    for (const item of citations.filter((citation) => /^(METAR|TAF) /.test(citation.source))) {
      assert.ok(named.includes(item.source), item.source)
    }

    // The performance child reads the real POH table it cites.
    const [readCall] = callsOf(scenario.performanceInput)
    const doc = await run(readCall)
    assert.match(doc.content, /\| 4000 \| 2400 \| 68 \/ 111 \/ 7\.6 \| 64 \/ 110 \/ 7\.1 \|/)
    assert.match(doc.content, /\| 6000 \| 2400 \| 64 \/ 110 \/ 7\.2 \| 60 \/ 109 \/ 6\.8 \|/)
    assert.match(scenario.performanceBrief, /\[poh\/cruise-performance\.md, Figure 5-7\]/)

    // Turn 2 records the plan computeNavlog produced.
    const [fileCall] = callsOf(DEMO_FILE_PROMPT)
    const filed = await run(fileCall)
    assert.equal(filed.status, "recorded")
    assert.equal(filed.transmitted, false)
    assert.match(written.get(filed.path), /^\(FPL-N738ZU-VG\n/)

    for (const endpoint of Object.keys(stub.hits)) {
      assert.ok(stub.hits[endpoint] >= 1, `the scripted flow reaches ${endpoint}`)
    }
  } finally {
    await tools?.unregister()
    if (previous === undefined) delete process.env[awcBaseUrlVariable]
    else process.env[awcBaseUrlVariable] = previous
    await stub.close()
  }
})

test("demoAwcData serves the weather the scenario's forecast expects for any clock", () => {
  for (const now of SCENARIO_NOWS) {
    const scenario = demoScenario({ now })
    const data = demoAwcData(now)
    for (const id of ["KSTP", "KRST"]) {
      assert.equal(data.metars[id].fltCat, "VFR")
      assert.match(data.tafs[id].rawTAF, / P6SM SKC$/)
      assert.ok(Date.parse(data.metars[id].reportTime) <= now + 60 * 60_000)
    }
    assert.equal(data.windsRegion, "all")
    const product = data.windtemp(String(scenario.windsForecastHours).padStart(2, "0"))
    assert.match(product, /^MSP 3220 3220\+05 /m)
    const [wind] = scenario.forecast.winds
    const forUse = /FOR USE (\d{4}-\d{4}Z)/.exec(product)[1]
    const validAt = resolveDayGroup(/VALID (\d{6}Z)/.exec(product)[1], Date.parse(scenario.departureUtc))
    const window = forUseWindow(forUse, validAt)
    assert.deepEqual(
      [wind.forUseFromUtc, wind.forUseToUtc],
      [new Date(window.from).toISOString(), new Date(window.to).toISOString()],
    )
  }
})

/** A `DDHHMMZ` group as the instant nearest `near` whose day of the month matches. */
function resolveDayGroup(group, near) {
  const match = /^(\d{2})(\d{2})(\d{2})Z$/.exec(group)
  assert.ok(match, `${group} is a DDHHMMZ group`)
  const [, day, hour, minute] = match.map(Number)
  const candidates = []
  for (let offset = -3; offset <= 3; offset += 1) {
    const date = new Date(near + offset * 86_400_000)
    if (date.getUTCDate() !== day) continue
    candidates.push(
      Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), day, hour, minute),
    )
  }
  assert.ok(candidates.length > 0, `${group} falls within three days of the flight`)
  return candidates.sort((a, b) => Math.abs(a - near) - Math.abs(b - near))[0]
}

/** The absolute FOR USE window around `validAt`: the HHMM at or before it to the HHMM at or after it. */
function forUseWindow(forUse, validAt) {
  const match = /^(\d{2})(\d{2})-(\d{2})(\d{2})Z$/.exec(forUse)
  assert.ok(match, `${forUse} is an HHMM-HHMMZ window`)
  const [, fromH, fromM, toH, toM] = match.map(Number)
  const valid = new Date(validAt)
  const sameDay = (h, m) =>
    Date.UTC(valid.getUTCFullYear(), valid.getUTCMonth(), valid.getUTCDate(), h, m)
  let from = sameDay(fromH, fromM)
  if (from > validAt) from -= 86_400_000
  let to = sameDay(toH, toM)
  if (to < validAt) to += 86_400_000
  return { from, to }
}

/** The forecast fields the scenario scripts: what the capture and the brief rely on. */
function forecastFacts(forecast) {
  return {
    winds: forecast.winds.map(
      ({ leg, station, altitudeFt, dirDegTrue, speedKt, forUseFromUtc, forUseToUtc, covered }) => ({
        leg,
        station,
        altitudeFt,
        dirDegTrue,
        speedKt,
        forUseFromUtc,
        forUseToUtc,
        covered,
      }),
    ),
    airports: forecast.airports.map(({ id, role, categoryNow, categoryAtTime }) => ({
      id,
      role,
      categoryNow,
      categoryAtTime,
    })),
    advisories: forecast.advisories,
    coverage: forecast.coverage,
    verdictFloor: forecast.verdictFloor,
  }
}

test("the real computeNavlog picks the scenario's FB product and computes its forecast at every capture hour", async () => {
  const { readForecast } = await importTemplate("web/app/lib/forecast.ts")
  const { resolveVerdict } = await importTemplate("web/app/lib/verdict.ts")
  const awcBaseUrlVariable = "B4_AWC_BASE_URL"
  const previous = process.env[awcBaseUrlVariable]
  try {
    for (const now of SCENARIO_NOWS) {
      const scenario = demoScenario({ now })
      const navlogCall = fixtureGroups(scenario.fixtures)
        .get(DEMO_PROMPT)
        .map((fixture) => fixture.response.toolCalls?.[0])
        .find((call) => call?.name === "computeNavlog")
      const stub = await startAwcStub({ now })
      try {
        process.env[awcBaseUrlVariable] = stub.baseUrl
        // Each tsImport is a fresh module namespace, so the tool's shared AWC
        // client is rebuilt and reads this stub's base URL.
        const { default: computeNavlog } = await importTemplate("server/src/tools/computeNavlog.ts")
        // The tool places the FB headers' day groups around its own clock,
        // which in a capture is the clock the scenario was built from.
        const realNow = Date.now
        Date.now = () => now
        let navlog
        try {
          navlog = await computeNavlog(navlogCall.arguments, {
            signal: new AbortController().signal,
            fs: { async writeFile() {} },
          })
        } finally {
          Date.now = realNow
        }
        const label = new Date(now).toISOString()
        const departure = Date.parse(scenario.departureUtc)
        const eta = Date.parse(scenario.etaUtc)
        assert.equal(navlog.departureTimeUtc, scenario.departureUtc, label)
        assert.equal(navlog.legs.at(-1).etaUtc, scenario.etaUtc, label)
        assert.deepEqual(navlog.totals, scenario.navlog.totals, label)
        // The one leg's winds: MSP's 320/20 from the product whose FOR USE
        // window spans the whole flight, so the forecast is not preliminary.
        const [wind] = navlog.forecast.winds
        assert.ok(
          Date.parse(wind.forUseFromUtc) <= departure && eta <= Date.parse(wind.forUseToUtc),
          `${label}: the winds' window ${wind.forUseFromUtc}..${wind.forUseToUtc} spans the flight`,
        )
        assert.deepEqual(forecastFacts(navlog.forecast), scenario.forecast, label)
        assert.deepEqual(navlog.forecast.notes, [], label)
        // The web reads that block as it is: VFR at both ends, one winds
        // entry, no advisory, and the planner's GO stands on the GO floor.
        const forecast = readForecast(navlog)
        assert.notEqual(forecast, null, label)
        assert.deepEqual(
          forecast.airports.map((airport) => [airport.id, airport.categoryNow, airport.categoryAtTime]),
          [
            ["KSTP", "VFR", "VFR"],
            ["KRST", "VFR", "VFR"],
          ],
        )
        for (const airport of forecast.airports) {
          assert.match(airport.metar.raw, new RegExp(`^METAR ${airport.id} `))
          assert.match(airport.taf.raw, new RegExp(`^TAF ${airport.id} `))
        }
        assert.equal(forecast.winds.length, 1)
        assert.deepEqual(forecast.advisories, [])
        assert.equal(forecast.verdictFloor.level, "GO")
        const verdict = resolveVerdict({ forecast, answer: scenario.planAnswer })
        assert.equal(verdict.level, "GO")
        assert.equal(verdict.raisedFrom, undefined)
      } finally {
        await stub.close()
      }
    }
  } finally {
    if (previous === undefined) delete process.env[awcBaseUrlVariable]
    else process.env[awcBaseUrlVariable] = previous
  }
})

test("every capture minute of a day gets a covering FB product and a covering TAF", async () => {
  const { parseWindsAloft } = await importTemplate("server/src/lib/winds-aloft.ts")
  const start = Date.parse("2026-10-08T00:00:00.000Z")
  for (let now = start; now < start + 86_400_000; now += 10 * 60_000) {
    // demoScenario refuses to script a brief whose coverage the stub would not serve.
    const scenario = demoScenario({ now })
    const data = demoAwcData(now)
    const product = parseWindsAloft(data.windtemp(String(scenario.windsForecastHours).padStart(2, "0")))
    const departure = Date.parse(scenario.departureUtc)
    const eta = Date.parse(scenario.etaUtc)
    const window = forUseWindow(product.forUse, resolveDayGroup(product.validAt, departure))
    assert.ok(window.from <= departure && eta <= window.to, new Date(now).toISOString())
    assert.ok(resolveDayGroup(product.basedOn, now) <= now)
    for (const id of ["KSTP", "KRST"]) {
      const taf = data.tafs[id]
      assert.ok(taf.validTimeFrom * 1000 <= departure && eta <= taf.validTimeTo * 1000)
      assert.ok(Date.parse(taf.issueTime) <= now)
    }
  }
})

test("assertScenarioCurrent throws once 1400Z has passed since the scenario was built", () => {
  const scenario = demoScenario({ now: Date.parse("2026-10-08T13:50:00.000Z") })
  assert.equal(scenario.departureUtc, "2026-10-08T14:00:00.000Z")
  assertScenarioCurrent(scenario, Date.parse("2026-10-08T13:59:59.999Z"))
  assertScenarioCurrent(scenario, Date.parse("2026-10-08T14:00:00.000Z"))
  assert.throws(
    () => assertScenarioCurrent(scenario, Date.parse("2026-10-08T14:00:00.001Z")),
    /stale: "1400Z" now resolves to 2026-10-09T14:00:00\.000Z, but the scenario scripted 2026-10-08T14:00:00\.000Z/,
  )
  // The default clock is the wall clock, which a scenario built now agrees with.
  assertScenarioCurrent(demoScenario())
})

test("the scripted order and tools agree with the template's route and subagent definitions", async () => {
  // The prompt is a template literal, so its backticks are escaped in the source.
  const routeSource = (
    await readFile(join(TEMPLATE_ROOT, "server/src/app/navlog/index.ts"), "utf8")
  ).replaceAll("\\`", "`")
  const steps = [...routeSource.matchAll(/^(\d+)\. (.*)$/gm)].map((m) => ({
    number: Number(m[1]),
    text: m[2],
  }))
  assert.ok(steps.length >= 7, "the route prompt has numbered steps")
  // Where each tool is called, by its backticked name; the todos step names no tool.
  const callIn = {
    readDoc: /`readDoc\(/,
    recall: /`recall\(/,
    resolveDeparture: /`resolveDeparture\(/,
    writeTodos: /\btodos\b/,
    lookupAirport: /`lookupAirport`/,
    task: /`task\(/,
    computeNavlog: /`computeNavlog`/,
  }
  const stepOf = (tool) => steps.find((step) => callIn[tool].test(step.text))?.number
  const order = Object.keys(callIn)
  const numbers = order.map(stepOf)
  for (const [index, tool] of order.entries()) {
    assert.equal(typeof numbers[index], "number", `the route prompt has a step that calls ${tool}`)
    if (index > 0) {
      // Step 1 reads the baseline and recalls the overrides together.
      const sameStep = tool === "recall" && order[index - 1] === "readDoc"
      assert.ok(
        sameStep ? numbers[index] === numbers[index - 1] : numbers[index] > numbers[index - 1],
        `${tool} (step ${numbers[index]}) comes after ${order[index - 1]} (step ${numbers[index - 1]})`,
      )
    }
  }
  // The scripted parent follows that order; remember is the route's to place (steps 1 and 10).
  const scripted = DEMO_PLAN_TOOLS.filter((tool) => tool !== "remember").filter(
    (tool, index, all) => tool !== all[index - 1],
  )
  assert.deepEqual(scripted, order)
  assert.ok(steps.some((step) => /`remember`|`remember\(/.test(step.text)))

  const subagentsRoot = join(TEMPLATE_ROOT, "server/src/app/navlog/subagents")
  const subagents = (await readdir(subagentsRoot, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  const listed = (source, key) => {
    const match = new RegExp(`\\b${key}: \\[([^\\]]*)\\]`).exec(source)
    assert.ok(match, `the subagent lists ${key}`)
    return [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1])
  }
  for (const now of SCENARIO_NOWS) {
    const scenario = demoScenario({ now })
    const groups = fixtureGroups(scenario.fixtures)
    const tasks = groups
      .get(DEMO_PROMPT)
      .flatMap((fixture) => fixture.response.toolCalls ?? [])
      .filter((call) => call.name === "task")
      .map((call) => call.arguments)
    assert.deepEqual(tasks.map((task) => task.subagent).sort(), subagents)
    for (const task of tasks) {
      const source = await readFile(join(subagentsRoot, task.subagent, "index.ts"), "utf8")
      const allow = listed(source, "allow")
      const deny = listed(source, "deny")
      const called = groups.get(task.input).flatMap((fixture) => fixture.response.toolCalls ?? [])
      assert.ok(called.length > 0)
      for (const call of called) {
        assert.ok(allow.includes(call.name), `${task.subagent} allows ${call.name}`)
        assert.ok(!deny.includes(call.name), `${task.subagent} does not deny ${call.name}`)
      }
    }
  }
})
