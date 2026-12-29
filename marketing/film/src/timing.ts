import film from "../film.json"

/**
 * Every moment of the film, in seconds. One continuous shot in four beats:
 * Finder, editor, deploy, app. It ends in the pose it opens with. Each key
 * moment holds while its line in narration.vtt is spoken.
 */
export const DURATION = film.duration
export const FPS = film.fps

export const T = {
  // Finder
  reach: 0.6,
  select: 1.5,
  open: 1.75,
  expand: [2.2, 2.4, 2.6],
  reachFile: 3.7,
  selectFile: 4.85,
  // Editor
  edit: 5.1,
  mark: 6,
  type: 6.4,
  key: 0.09,
  keys: 7.5,
  save: 8.05,
  // Deploy
  lift: 9.3,
  toHub: 9.95,
  hub: 10.55,
  toPreview: 12.9,
  split: 13.6,
  build: 14,
  ready: 16.1,
  whole: 17,
  signal: 18,
  // App
  app: 18.65,
  dive: 18.75,
  synced: 19.5,
  thread: 20.7,
  ask: 20.85,
  work: 21.1,
  reply: 21.6,
  // Back to the Finder
  back: 23.3,
} as const
