# Home film

The "save to running" film on the b4.run home page: an agent gets a
new tool that needs approval, its snapshot reaches the hub, a private LangSmith preview
builds, and the agent asks in Agent Workspace before it refunds an order. It is 60
seconds long and ends where it starts.

This is not a workspace package. It has its own lockfile, and the website uses only
the files it renders.

```bash
cd marketing/film
npm ci
export FILM_BROWSER=/path/to/chrome-headless-shell
npm run check                              # types
node render.mjs --proof                    # 24 stills of each cut, in out/
node render.mjs --proof wide --at 5.2,5.3  # stills at those seconds
node render.mjs                            # both cuts and posters, to apps/web/public/media/home
```

`FILM_BROWSER` is required, because Remotion would otherwise download its own copy.
A Playwright `chromium_headless_shell` works. `ffmpeg` has to be on the path.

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
