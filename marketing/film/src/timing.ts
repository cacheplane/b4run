/**
 * Every moment of the film, in seconds. One continuous shot in four beats:
 * Finder, editor, deploy, app. It ends in the pose it opens with.
 */
export const DURATION = 16
export const FPS = 60

export const T = {
  // Finder
  reach: 0.2,
  select: 0.95,
  open: 1.15,
  expand: [1.5, 1.66, 1.82],
  reachFile: 1.75,
  selectFile: 2.45,
  // Editor
  edit: 2.65,
  mark: 3.55,
  type: 3.85,
  key: 0.075,
  keys: 4.4,
  save: 4.85,
  // Deploy
  lift: 5.15,
  toHub: 5.65,
  hub: 6.25,
  toPreview: 6.95,
  split: 7.6,
  build: 7.9,
  ready: 9.05,
  whole: 9.4,
  signal: 10.65,
  // App
  app: 11.3,
  dive: 11.4,
  synced: 12.15,
  thread: 13.2,
  ask: 13.35,
  work: 13.55,
  reply: 13.95,
  // Back to the Finder
  back: 15.35,
} as const

/** A frame that tells most of the story on its own, for the poster. */
export const POSTER = 10.6
