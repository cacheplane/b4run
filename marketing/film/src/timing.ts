import film from "../film.json"

/**
 * Every moment of the film, in seconds. One continuous shot in five beats:
 * Finder, new tool, approval, deploy, app. It ends in the pose it opens with.
 * Each key moment holds while its line in narration.vtt is spoken.
 */
export const DURATION = film.duration
export const FPS = film.fps

export const T = {
  // Finder
  reach: 0.4,
  select: 1.2,
  open: 1.4,
  expand: [1.8, 2, 2.2],
  reachFile: 3,
  selectFile: 3.9,
  // Editor: the new tool
  edit: 4.1,
  create: 5,
  close: 6.1,
  tool: 6.5,
  toolKey: 0.017,
  point: 9.6,
  // Editor: its approval
  toIndex: 11.2,
  line: 11.9,
  approve: 12.1,
  approveKey: 0.026,
  keys: 14.7,
  save: 15.3,
  // Deploy
  lift: 16.3,
  toHub: 16.9,
  hub: 17.5,
  toPreview: 19.1,
  split: 19.8,
  build: 20.1,
  ready: 21.9,
  whole: 22.7,
  signal: 23.5,
  // App
  app: 24.1,
  dive: 24.2,
  synced: 24.95,
  thread: 26.1,
  type: 26.4,
  typeKey: 0.035,
  ask: 27.2,
  stop: 28,
  reachAllow: 30.6,
  allow: 31.6,
  reply: 32.4,
  done: 33.1,
  // Back to the Finder
  back: 35.2,
} as const
