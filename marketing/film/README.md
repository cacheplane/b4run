# Films

Every film on b4.run, drawn in code and rendered to the website.

| Film | Page | Manifest | Length |
|---|---|---|---|
| `save-to-running` | Home | `film.json` | 60 s, narrated |
| `hero` | Framework, first screen | `films/hero/film.json` | 13 s, silent |
| `guarded` | Framework, "Guarded" | `films/guarded/film.json` | 12 s, silent |
| `files` | Framework, "Files" | `films/files/film.json` | 12 s, silent |
| `durable` | Framework, "Durable" | `films/durable/film.json` | 13 s, silent |
| `protocols` | Framework, "Open protocols" | `films/protocols/film.json` | 13 s, silent |
| `visible` | Framework, "Visible" | `films/visible/film.json` | 13 s, silent |
| `tested` | Framework, "Tested" | `films/tested/film.json` | 13 s, silent |
| `shipped` | Framework, "Shipped" | `films/shipped/film.json` | 12 s, silent |
| `app-hero` | Agent Workspace page (`/app`), first screen | `films/app-hero/film.json` | 13 s, silent |
| `app-together` | Agent Workspace page, "Together" | `films/app-together/film.json` | 13 s, silent |
| `app-attended` | Agent Workspace page, "Attended" | `films/app-attended/film.json` | 11 s, silent |
| `app-readable` | Agent Workspace page, "Readable" | `films/app-readable/film.json` | 13 s, silent |
| `app-organized` | Agent Workspace page, "Organized" | `films/app-organized/film.json` | 13 s, silent |
| `app-saved` | Agent Workspace page, "Saved" | `films/app-saved/film.json` | 14 s, silent |
| `app-previewed` | Agent Workspace page, "Previewed" | `films/app-previewed/film.json` | 13 s, silent |

The home film shows an agent that gets a new tool that needs approval, its snapshot
reaching the hub, a private LangSmith preview building, and the agent asking in Agent
Workspace before it refunds an order. Every film ends where it starts.

This is not a workspace package. It has its own lockfile, and the website uses only
the files it renders.

```bash
cd marketing/film
npm ci
export FILM_BROWSER=/path/to/chrome-headless-shell
npm run check                              # types
node render.mjs --proof                    # 24 stills of each cut, in out/
node render.mjs --proof wide --at 5.2,5.3  # stills at those seconds
node render.mjs                            # the home film: both cuts and posters, to the website
node render.mjs --film hero                # another film; --proof, --at and a cut work with it
```

`FILM_BROWSER` is required, because Remotion would otherwise download its own copy.
A Playwright `chromium_headless_shell` works. `ffmpeg` has to be on the path.

## Add a film

1. Write `films/<name>/film.json`:

   | Field | What it is |
   |---|---|
   | `name` | The folder's name, and the start of every file rendered. |
   | `fps`, `duration` | Frames a second, and seconds. |
   | `poster` | The frame that stands for the film. Pick one that reads as a still. |
   | `publish` | Where the files go, from the manifest. |
   | `cuts` | `wide`, `tall` or both. |
   | `crf`, `limit` | x264 quality for each cut, and the most KB a cut may be. Over it, the render fails. |
   | `beats` | When each thing happens, in seconds. A silent film is timed from these alone. |

2. Draw it in `src/films/<name>/`, on the grids in `src/films/clip.ts` (1600 x 1000 and
   1000 x 1250), inside `Stage`, with the pieces in `src/kit.tsx`.
3. Add it to the list in `src/index.tsx`, and to the table above.
4. Render it with `--proof`, look at both cuts, then render it. Read the tall cut at 375
   pixels wide.

Show only what is true. Terminal lines, requests and events come from the CLI's source or a
real run, copied as they are. When those change, change the film.

- `hero`: the startup lines are `authBootLine`, `threadAccessBootLine` and `DevSession.start`
  in `packages/cli/src/lib/dev`. `--port 3000` is there because `b4 dev` alone picks a free port.
- `guarded`: `src/AgentWorkspace.tsx`, the home film's own thread and approval card, given
  this film's times.
- The other six: `SOURCES.md` in each film's `src/films` folder.

## The home film

- `film.json` holds the frame rate, the reading pace, the pauses and the shots. `node
  ../studio/retime.mjs` works out the length, the shot times and the poster frame.
- `src/timing.ts` hangs every beat on the words it shows.
- `narration.vtt` holds the script. Record it with the studio: `../README.md`.
- `src/layout.ts` holds the two cuts: `wide` on a 960 x 540 grid, `tall` on 400 x 500.
- `src/motion.ts` is adapted from Cinetic (MIT, `CINETIC-LICENSE`).
- `assets/` holds Hanken Grotesk and JetBrains Mono (OFL, licences beside them).

The app screens follow Agent Workspace. When its Project sync or tool approval wording changes, change
`src/AgentWorkspace.tsx` and render again.

Remotion has its own licence: free for individuals and for companies of up to three
people, paid above that. See `node_modules/remotion/LICENSE.md`.
