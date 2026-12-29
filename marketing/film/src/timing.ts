import film from "../film.json"
import narration from "../narration.vtt"

/**
 * Every moment of the film, in seconds. One continuous shot: Finder, new tool,
 * approval, sync, deploy, app. It ends in the pose it opens with.
 *
 * The words lead. `node marketing/studio/retime.mjs` times each cue at film.json's
 * pace, and the beats below hang on the words they show, so the picture follows
 * when the pace changes. Changing a word used here stops the render with its name.
 */
export const DURATION = film.duration
export const FPS = film.fps

const seconds = (time: string) =>
  time.split(":").reduce((sum, part) => sum * 60 + Number(part), 0)
const cues = narration
  .trim()
  .split(/\n\n+/)
  .slice(1)
  .map((block) => {
    const [times = "", ...lines] = block.split("\n")
    const [start = "", end = ""] = times.split(" --> ")
    return { start: seconds(start), end: seconds(end), text: lines.join(" ") }
  })
const count = (text: string) => text.split(/\s+/).filter(Boolean).length

/** When these words begin, at an even pace through their cue. */
function on(phrase: string) {
  const cue = cues.find(({ text }) => text.includes(phrase))
  if (!cue) throw new Error(`The narration no longer says "${phrase}"`)
  const before = count(cue.text.slice(0, cue.text.indexOf(phrase)))
  return cue.start + ((cue.end - cue.start) * before) / count(cue.text)
}
/** When the cue that says these words ends. */
function after(phrase: string) {
  const cue = cues.find(({ text }) => text.includes(phrase))
  if (!cue) throw new Error(`The narration no longer says "${phrase}"`)
  return cue.end
}

const open = on("a folder")
const edit = on("Let’s say") - 0.05
const create = on("add a tool")
const line = on("one line") - 0.3
const save = on("save, and") + 0.1
const folder = on("that’s it") + 0.1
const lift = on("so my changes") - 0.1
const hub = on("as a new snapshot")
const preview = on("From there") + 0.1
const build = on("builds as a private")
const verified = on("verified.")
const back = on("Back on my Mac")
const sent = after("for a refund") + 0.15
const allow = on("it once") + 0.1

export const T = {
  // Finder
  reach: on("I build"),
  select: open - 0.25,
  open,
  /** src, app, hello and, once the editor covers the list, tools. */
  expand: [open + 0.4, open + 0.6, open + 0.8, create],
  reachFile: open + 1.1,
  selectFile: edit - 0.2,
  // Editor: the new tool
  edit,
  create,
  close: create + 0.95,
  tool: create + 1.1,
  toolKey: 0.012,
  point: on("billing API") + 0.15,
  // Editor: its approval
  toIndex: on("refunds are real"),
  line,
  approve: line + 0.2,
  approveKey: 0.022,
  keys: save - 0.8,
  save,
  // The folder again, and its sync
  folder,
  /** The badges settle in turn: the two files, then tools, hello, app and src. */
  settled: on("watches the folder") + 0.2,
  ripple: 0.15,
  lift,
  pack: lift + 0.75,
  // Deploy
  toHub: hub - 0.7,
  hub: hub - 0.1,
  toPreview: preview,
  split: build,
  build: build + 0.3,
  /** Every block is in place. The old preview still serves until this one is checked. */
  built: on("And the deploy"),
  ready: verified,
  retire: verified + 0.5,
  whole: verified + 1.1,
  signal: back - 0.1,
  // App
  app: back + 0.45,
  dive: back + 0.5,
  synced: back + 1.2,
  thread: on("the bot for"),
  type: on("the bot for") + 0.35,
  typeKey: 0.035,
  ask: sent,
  stop: on("stops and asks"),
  reachAllow: on("I’ll allow it") - 0.55,
  allow,
  reply: allow + 0.7,
  done: allow + 1.4,
  // Back to the Finder
  back: DURATION - 0.8,
} as const
