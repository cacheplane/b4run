# Brand assets

The b4.run brand rules, logos, and the reproducible navlog demo media live here.
The current system is **B4 Family v2** (December 28, 2026). It replaced Paper Relay
v1.

- [Brand guidelines](./guidelines.md): positioning, logo, color, type, components,
  voice and claims.
- [Website design system](./website-design-system.md): how `apps/web` implements
  it, and how to add a page.

## Logos

- `b4-logo-horizontal-black-on-white.png`: primary logo, light background.
- `b4-logo-horizontal-white-on-black.png`: inverted, dark background.
- `b4-social-avatar-white-on-black-1024.png`: square social avatar.

The artwork is the D2.2 lettering, drawn as native SVG geometry. The compact mark
is `b4` and the wordmark is `b4.run`. Neither changed in this version.

## Public kit

- [Brand guide page](../../apps/web/public/brand/identity/index.html), served at
  `https://b4.run/brand/identity/index.html`
- [Public guidelines](../../apps/web/public/brand/identity/guidelines.md)
- [Usage notes](../../apps/web/public/brand/identity/usage-notes.md)
- [Asset manifest](../../apps/web/public/brand/assets.json)
- [Downloadable kit](../../apps/web/public/brand/b4-run-brand-assets.zip)

Public logo URLs stay stable. The lime and orange ("Tight Shift") logos remain at
their URLs as archived files and are not for new work.

`identity/fonts/` still holds two Inter files. The demo video director, the
repository social card and some Open Graph images load them. They are not in the
kit. Remove them when
nothing in the repository reads them.

### Updating the kit

No script builds the kit. When the brand changes:

1. Edit `guidelines.md` here, then copy it to
   `apps/web/public/brand/identity/guidelines.md`. The two are the same except for
   links, which must work from inside the kit.
2. Update the brand guide page, usage notes, usage sheet and `assets.json`, and
   give `assets.json` a new dated `version`.
3. Rebuild the ZIP from the repository root. This refreshes `identity/` and the
   manifest and keeps the other folders as they are:

```sh
kit="$(mktemp -d)"
zip=apps/web/public/brand/b4-run-brand-assets.zip
unzip -q "$zip" -x "b4-run-brand-assets/identity/*" -d "$kit"
cp -R apps/web/public/brand/identity "$kit/b4-run-brand-assets/identity"
cp apps/web/public/brand/assets.json "$kit/b4-run-brand-assets/assets.json"
(cd "$kit" && zip -qrX kit.zip b4-run-brand-assets -x "*.DS_Store" "*/fonts/Inter-*")
cp "$kit/kit.zip" "$zip"
```

4. Run `pnpm --dir apps/web exec vitest --run app/brand-reference-url.test.ts`.
   It checks that every file the guide page links to exists.

## Repository social preview

- [1280×640 PNG](./b4-repository-social.png): ready for repository and social sharing.
  It is the home page's link-preview card at GitHub's size: "Dropbox for agents.",
  Agent Workspace on a Mac and an iPhone, and agent folder, hub, LangSmith along
  its foot. Both are drawn by `apps/web/app/og/flow-card.ts`.

Regenerate from the repository root with installed dependencies:

```sh
node apps/web/scripts/export-repository-social.mjs
```

The PNG is drawn by the renderer the site's social cards use, with the checked-in
Hanken Grotesk font embedded, so it does not depend on installed fonts.
The assets are committed here; GitHub's repository social-preview setting is a
separate upload in repository settings. This script does not change that setting.

## Navlog demo media

The demo video alternates the code behind each navlog feature with the
feature running in the real Workbench, in about 50 seconds. The root README
embeds a GitHub-hosted copy of the MP4 with GitHub's inline player; re-upload
it through github.com whenever the video is re-recorded (see the recording
guide). The npm READMEs show the poster, linked to the MP4 on the B4.run media
store, with a “Watch the 50-second navlog demo” link; the media store copy is
the canonical media for them and the website. There is no README animation.

- `demo/transcript.md` — exact static walkthrough of the video, beat by beat.
- `demo/storyboard.mjs` — the twelve beats as data: headlines, the files and
  focal lines of the code beats, and the Workbench action and camera preset of
  the app beats.
- `demo/scenario.mjs` — the two prompts and the deterministic aimock script for
  both turns and both subagents, built from one clock reading.
- `demo/awc-stub.mjs` — the loopback stub of aviationweather.gov and NOAA's winds server that
  the weather tools read during a capture.
- `demo/director.mjs` — the director page: headlines, camera, crossfades, the
  code layers, and the frame that holds the real Workbench.
- `demo/capture.mjs` — real internal scaffold, test, Workbench, and Playwright
  capture orchestration, including the approval click.
- `demo/encode.mjs` — trims the recording to the beats and encodes the MP4,
  the WebM, and the poster.
- `demo/check-media.mjs` — local codec, geometry, duration (45–75 s), size
  (12,000,000 bytes per video), poster, transcript, and caption contract
  checker.
- `demo/upload.mjs` — publishes the MP4 and WebM to their stable media-store
  paths and writes `apps/web/app/lib/demo-media.json`.
- `../../apps/web/public/demo/product-loop-poster.webp` — committed poster,
  shown by the READMEs and the website.
- `product-loop.gif` — the earlier README GIF. It stays only because READMEs
  already published to npm load it from `main`; nothing regenerates it.

MP4, WebM, the raw screencast video, test logs, summaries, and media manifests
are generated under the gitignored `demo/artifacts/` and
`demo/raw-recordings/` directories. Only the poster, the legacy GIF, the
transcript, the catalog, and the capture sources are committed.

## Regenerate and validate

From the repository root:

```bash
pnpm media:readme:capture
pnpm media:readme:check -- --local
```

See [recording-guide.md](./recording-guide.md) for prerequisites, the
storyboard, deterministic capture boundaries, and asset inspection guidance.
These commands create local assets only. They do not upload media or create a
remote store.

## Determinism and truthfulness

The capture creates the current local navlog starter in internal mode, runs
its real `npm test` path, and drives the generated Workbench against aimock and
a loopback AWC stub. Provider credentials are removed from child environments.
The Workbench has no demo or fixture mode; only its model endpoint and the
server's weather base URL are redirected by the capture process to the
deterministic services. Every tool runs for real against them, and the weather
on screen is the stub's fixed data, which the transcript says.

The capture records one flagship from one page, the director page
(`demo/director.mjs`). Playwright serves it through a route at the Workbench's
own origin, so the request never reaches the Workbench server, and the real
Workbench runs inside its iframe. The code beats show the generated files
unedited, each with its focal line marked.

All motion (headlines, the camera, and crossfades) is CSS on the director
page. The product moments happen in real time inside the frame: the planning
turn, the approval card and the Allow once click, the filing turn, the
suggested memory, the frame reload, and the restored thread. The first prompt
is filled into the composer before recording, and the filing prompt is filled
in one step; the transcript discloses both. Holds are real waits. The encoder
only trims the recording to the beats; it adds no holds, overlays, or labels,
and it never fabricates a source file, test result, tool call, response,
reload, or restored state. The poster is a frame of the encoded MP4.
