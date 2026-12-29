# Films and the recording studio

- `film/` draws the home page film from code. See `film/README.md`.
- `studio/` records a voice-over against a film, with the script scrolling in time.

Neither is a workspace package. Run everything here from the repository root, with
Node 24.2 or later. Mixing and exporting need `ffmpeg` and `ffprobe` on the path.

## Record the home film

**1. Start the studio**, then open <http://127.0.0.1:8741/> in desktop Chrome.

```bash
node marketing/studio/server.mjs
```

Pick the input, press **Check mic** and see the meter move. **Rehearse** plays the film
and the script without recording. **Record** counts down from three, plays the film
muted, and records for three seconds after it ends. Listen back, press **Save Voice**
before you close or reload the tab, and note the "Film starts at" number on the take.
Shot review is at <http://127.0.0.1:8741/review>.

**2. Mix** the take, with that number:

```bash
node marketing/studio/produce.mjs mix ~/Downloads/take-1-Voice.webm 3.002
```

**3. Export** the narrated film, then listen to it:

```bash
node marketing/studio/produce.mjs export
open marketing/studio/out/save-to-running/save-to-running-wide-voice.mp4
```

**4. Publish** it to the website, and commit the files it copies:

```bash
node marketing/studio/produce.mjs publish
```

The Sound button on the home page appears once both narrated cuts are in
`apps/web/public/media/home/`. The site checks when it builds.

Set `PORT` to use another port. The studio listens on this machine only. Takes and
exports stay in `studio/out/` and your Downloads, which Git ignores or never sees.

## Change the words

`film/narration.vtt` is the one source for the prompter, the page's subtitles and the
exported captions. Keep it plain WebVTT: a blank line between cues, no names or settings,
times as `00:00:05.300`, each cue at least three seconds. Restart the studio after an
edit, and time the cues to your final read. `publish`, and rendering the film, copy it to
the website.

## Record another film

Give the film a `film.json` like `film/film.json`: its name, length, frame rate, poster
frame, shots, cuts, and the paths of its narration, picture and published folder,
relative to the manifest. Then name it for every studio command:

```bash
export STUDIO_FILM=marketing/another-film/film.json
```

The renderer leaves each silent cut in the published folder as `<name>-<cut>.mp4`.

## Check the studio

```bash
node marketing/studio/smoke.mjs
FULL_TAKE=1 node marketing/studio/smoke.mjs
```

Both use a simulated microphone and the Playwright browser this repository's tests use.
The first skips to the end of the film; the second plays it through.

The studio is Threadplane's, with this repository's film, colours and commands.
