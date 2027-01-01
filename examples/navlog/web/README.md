# B4.run Workbench — the navlog example's web client

A [CopilotKit](https://docs.copilotkit.ai) v2 app (`@copilotkit/react-core/v2` +
`@copilotkit/runtime/v2`) that talks to B4.run's `/navlog` agent over AG-UI. Its
required catch-all route (`app/api/copilotkit/[...path]/route.ts`) registers an
`B4HttpAgent` (`@b4run/ag-ui/client`) pointed at B4.run's encoded `/navlog#agent` endpoint. It is a
workbench rather than a chat widget: CopilotKit's stock `<CopilotChat>` sits in
the middle column, beside a sidenav and the map, inside B4.run's `<B4Activity>`, so each turn's plan, the
`performance` subagent, tool steps and approval appear in the conversation, and the
map, its route bar and the sheet read the same turns from outside the chat.

It runs live at <https://navlog-web.vercel.app>. The live app uses a real model;
there is no aimock/demo mode. Its browser test is
model-free and proves the page discovers `GET /api/copilotkit/info` instead of sending
a legacy base-URL POST.

## Layout

The window never scrolls: the workbench is one pane, and only the panels inside it
scroll (the connect screen scrolls itself on a short viewport).

- **Connect screen** (`app/components/ConnectScreen.tsx`) — replaces the whole shell when
  the B4.run server is not answering, with the two commands that start it. It re-probes
  every 5 seconds through `GET /api/b4/agents/%2Fnavlog%23agent` (an allowlisted read, so it
  measures B4.run's own liveness rather than this Next process's), and clears itself the
  moment the server comes up — no reload. "Try again" probes immediately.
- **Sidenav** (left, `app/components/SideNav.tsx`) — the wordmark, **New plan**, the recent
  threads (`app/components/ThreadRail.tsx`, each titled from its first user message) and
  **Memory**, a toggle that opens Memory mode and carries a badge counting the
  candidates waiting for review. On desktop the sidebar collapses to a 64px icon rail
  (the toggle is in its top row), and the choice is remembered per browser.
- **Route map** (right column, `app/components/RouteMap.tsx`) — a
  [Leaflet](https://leafletjs.com) map on OpenStreetMap tiles (credited in the map's
  attribution control, as the tile policy requires), shown in grey so the ink route and the
  flight-category colors carry the map. It draws the planned route, one marker per
  waypoint colored by flight category and labelled with the category as text, and the
  cruise magnetic heading at each leg's midpoint, then fits the route inside its
  panel. The en-route reporting stations from the latest `findRouteStations` result
  draw as small grey markers with their identifier and category. Airport and station
  markers are buttons: clicking one opens a panel in the map's corner with the id, the
  category now and at ETA, and the raw METAR and TAF from computeNavlog's forecast (Escape
  or the close button dismisses it); navaid markers are labels only. Labels never
  sit on each other or on another marker's dot (`app/lib/map/labels.ts`): each goes
  right of its dot, else left of it, else it hides until the marker is hovered or
  focused. The route's own waypoints always keep their labels; stations and draft
  points give way. Leaflet loads only in the browser (`next/dynamic` with `ssr: false`).
- **Chat** (middle column, `app/components/ChatDock.tsx`) — the thread title and run
  status above the chat (`app/components/NavlogChat.tsx`), which is `<CopilotChat>`
  with B4.run's slots (`useB4ChatSlots`):
  - one `TurnActivity` per turn: a summary line, the plan, the `performance`
    subagent nested, and each tool call as a step;
  - the kit's `ApprovalCard` for the `fileFlightPlan` approval; the input waits
    while it is open;
  - the agent's answer as a structured brief (see [Structured answer](#structured-answer));
  - `StepViews.tsx`, through `B4Activity`'s `renderStep`: a totals view for
    `computeNavlog` and the image for `renderChart`;
  - the starter suggestions before the first message (`DemoSuggestions.tsx`);
  - PNG, JPEG, GIF and WebP attachments up to 4 MB when the route's model takes
    images; a refused file gets one dismissible line above the chat;
  - notices for parts the model never saw (`b4.content_parts_dropped`,
    `DropNotices.tsx`) and a banner for run errors (`RunError.tsx`).
- **Route bar** (across the top of the map, `app/components/RouteBar.tsx`) — the route as
  pills (airports in ink, navaids in cobalt, each with a remove button), an
  autocomplete input, the cruise altitude (1000 to 17500 ft), the departure, the
  draft's great-circle distance and **Plan** (**Replan** once a navlog exists). The
  input is a combobox over `GET /api/waypoints?q=` (`app/api/waypoints/route.ts`), which
  searches the bundled `data/waypoints.json` server-side (`app/lib/waypoint-search.ts`:
  identifier or local-code prefix first, then a name substring, at most 8 results).
  Enter, Tab or space adds the highlighted match, so `KPAO SNS KSBA` typed with spaces
  builds the route; Backspace in an empty input removes the last pill. Drag a pill to
  reorder the route (on a touch screen, hold it first), or focus its identifier and
  press ArrowLeft, ArrowRight, Home or End (`app/lib/use-pill-reorder.ts`); a pill held
  near either end of a long route scrolls the row. Each waypoint
  draws on the map at once, dashed while the draft differs from the planned route, and
  a drag previews its new order on the map before the drop.
  Plan sends one ordinary chat message, such as `Plan KPAO → SNS (VORTAC) → KSBA at
  5500 ft, departing 1400Z.` (`replanMessage` in `app/lib/route-draft.ts`), and a new
  navlog resets the bar to the planned route, altitude and departure. The open list
  notes "Waypoints: OurAirports <date>, not for navigation"; the snapshot and how to
  refresh it are in [`../server/README.md`](../server/README.md#the-waypoint-snapshot).
- **Navlog sheet** (under the map, `app/components/NavlogSheet.tsx`) — collapsed, one
  line of totals (route, distance, ETE, fuel, reserve, with a warning under 45 minutes).
  Open, a verdict strip (the go/no-go pill and its reason, which opens Brief) sits above
  four tabs: Legs · Weather · Totals & plan · Brief. **Legs** leads with the legs grid (`NavlogGrid.tsx`, on
  [pretable](https://www.npmjs.com/package/@pretable/react): TC, variation, MC, wind,
  WCA, MH, TAS, GS, distance, ETE, ETA and fuel per climb and cruise segment, with Leg
  pinned left). The grid scrolls in its own region above a fixed totals strip, and
  selecting a row lights that leg on the map. **Weather** (`WeatherTab.tsx`) opens with a
  coverage notice naming each gap when the forecasts do not yet reach the flight, then groups the
  forecast's airports as Origin, En route and Destination (`app/lib/weather-roles.ts`), each
  card with the category now → at its time and the raw METAR and TAF, or "Not in the
  forecast"; en route lists intermediate airports and stations by distance along the route
  ("98 nm along"). Below them come the winds aloft, one line per leg, and the advisories,
  the ones during the flight first. **Totals & plan** holds the totals tiles
  and the ICAO flight plan items 7 to 19 (`FlightPlanBlock.tsx`); **Brief** holds the
  full verdict card and the assistant's brief. **Print** prints the sheet alone on one
  landscape page (the `@media print` rules in `app/styles/print.css`), every leg included, with
  the Weather tab's content after the legs: the grid virtualizes rows, so print reads
  `NavlogTable.tsx`, a plain table of every leg that shows only in print (the same
  component draws the phone's leg cards). **Copy FPL**
  copies the filing-ready `(FPL-…)` message. The chat's opened `computeNavlog` step
  (`StepViews.tsx`) shows the totals and a link that opens the sheet on Legs.
- **Phones** (under 1024 px) — a top row (menu, wordmark, New plan), one full-screen panel,
  and a bottom tab bar: **Chat**, **Map** (with the route bar, open before any plan so a
  route can be typed first) and **Navlog** (the sheet's strip and tabs, one card per leg on Legs). Map and Navlog
  get a dot when a navlog arrives while you are in the chat, and an approval always
  brings you back to Chat. The menu opens the sidenav as a drawer. Only the layout that
  applies is rendered (`app/lib/use-media-query.ts`), so there is always exactly one chat.

### How data reaches the map and the sheet

Nothing new is stored. The workbench derives every surface from the activity turns
`B4Activity` provides (`useB4ActivityContext`), through pure selectors with their own
unit tests:

- `latestNavlogResult(turns)` and `parseNavlog` (`app/lib/navlog-selectors.ts`) — the most
  recent `computeNavlog` tool result, parsed into the `Navlog` shape
  (`app/lib/navlog-types.ts` mirrors the server's type field for field).
- `readForecast(navlog)` (`app/lib/forecast.ts`) — the `forecast` block of that same
  `computeNavlog` result: each airport's METAR, TAF and category now and at its time, the
  winds per leg, the advisories with their relevance, coverage and the verdict floor.
  The server computes it; the web only renders it, so there is no prose to parse. A
  result without one leaves the Weather tab and marker panels empty rather than throwing.
- `routeGeometry(navlog)` (`app/lib/route-geometry.ts`) — the polyline, markers, heading
  labels and bounds the map draws.
- `latestRouteStations(turns)` and `groupByRole` (`app/lib/weather-roles.ts`) — the stations
  from the latest `findRouteStations` result, and the forecast's airports grouped as origin,
  en route (by distance along) and destination.

The route bar's draft (`app/lib/route-draft.ts`) is the one piece of local state: the
waypoints being typed, until Plan sends them or a new navlog replaces them.

```
browser
  → /api/copilotkit/* (app/api/copilotkit/[...path]/route.ts, this app, no API key)
    → B4HttpAgent → POST /agui/%2Fnavlog%23agent  (B4.run dev server, holds OPENAI_API_KEY)
      → live /navlog agent
        → AG-UI event stream back to the browser
```

- `app/api/copilotkit/[...path]/route.ts` — `CopilotRuntime` with
  `agents: { default: new B4HttpAgent({ ..., responseSchema: briefJsonSchema }) }`
  (see [Structured answer](#structured-answer)) and
  `runner: createB4AgentRunner(InMemoryAgentRunner, ...)` from
  `@b4run/ag-ui/copilotkit-runtime` (CopilotKit's runner class passed in), served through
  `createCopilotRuntimeHandler` from `@copilotkit/runtime/v2` with
  `basePath: "/api/copilotkit"` and shared `GET`/`POST` exports. No LLM credentials
  live here; the B4.run server holds `OPENAI_API_KEY`.
- `app/page.tsx` — `CopilotKit` (`runtimeUrl="/api/copilotkit"`,
  `useSingleEndpoint={false}`, a 100 ms render throttle) plus a
  `CopilotChatConfigurationProvider` carrying the active thread id. `AppShell` mounts
  `<B4Activity key={threadId}>` (keyed so a thread switch resets the turns and any open
  approval) and the chat column's `NavlogChat` inside it.

Components/hooks that omit `agentId` resolve CopilotKit's default agent id
(`"default"`), which the runtime route registers as the B4.run `/navlog` agent — same
pattern as `examples/chat/web`, no per-component wiring needed.

## Structured answer

The agent answers a plan with a structured brief rather than markdown. The
runtime route builds its agent as `B4HttpAgent({ responseSchema })` with the brief
kit's JSON Schema (`briefJsonSchema`, built with hashbrown's `createUiJsonSchema` in
`app/brief/kit.ts`), so every run sends it as `forwardedProps.responseSchema`. B4.run
binds it on the route's model as structured output, and `BriefRenderer` (`app/brief/`)
renders the streamed `{ ui: [...] }` as the BottomLine, RouteSummary, WatchFor,
KeyNumbers, Assumptions, Citations and Prose components, in the chat and in the
sheet's Brief tab. Tool-calling turns are unaffected. A markdown answer, which only a
thread from before the kit holds, renders as markdown in the chat; the Brief tab shows
only a structured answer, since a markdown one has no bottom line for the verdict card
to agree with.

The server must allow that key, and `../server/b4.config.ts` does, for this route
only:

```ts
server: {
  agui: { clientForwardedProps: { "/navlog": ["responseSchema"] } },
},
```

Without it the server refuses every run with a 422 `forwarded_props_not_allowed`.

## Thread history

Switching threads restores that conversation. The chat mounts per thread and calls
CopilotKit's `connect`; the runtime route's runner (`createB4AgentRunner`) answers by replaying
the `values.agui` snapshot from `GET /threads/:uuid` as the AG-UI events a live run would
have sent — messages, the turns (plan, subagents, tool steps), attachments and tool
media, and a parked approval. A restored thread and a live one therefore render through
one path, and the browser never reads thread state itself. The thread list
(`app/lib/thread-source.ts`) keeps only ids, titles and recency in `localStorage`.

The list and the threads' ownership live in different places: the list in this
browser's storage, ownership in the visitor cookie. Clear the cookie and the list still
names threads the server now refuses to the new visitor. So when a titled thread is
opened (on load, or picked in the sidebar), the page asks `GET /api/threads/:id`
(`app/api/threads/[id]/route.ts`, through `useForgetRefusedThread` in
`app/lib/use-forget-refused-thread.ts`), which answers 204 or 404 and nothing else, and a
404 removes the thread from the list and opens the next one. Only a 404 counts: a
server error or a rate-limit refusal keeps the row. A thread that gains its title while
open is not asked about: its first message titles it before the run has created it on
the server.

To try it locally, run both packages with the same `B4_INTERNAL_TOKEN` (so each visitor
is its own principal; without it one local principal owns every thread and nothing is
ever refused), plan a route, then in the browser's DevTools open Application → Cookies
and delete `__Host-b4_visitor`. Reload: opening the old thread removes it. To start over
completely, use Application → Storage → **Clear site data**, which clears the cookie
and the `b4.workbench.threads` list together.

A thread with no checkpoint yet (a brand-new one) restores as an empty chat, not an
error. What a restore does not bring back: drop notices (they come from stream-only
events), and a user image the adapter dropped (it never reached the checkpoint).

## Permission gates

The `fileFlightPlan` call is approval-gated. `B4Activity` handles the interrupt and
renders it as the kit's `ApprovalCard` in the chat; the input stays disabled until it is
answered. The call carries only the navlog's id and the pilot's own items, so the card's
title is the plan itself, which the server's `fileFlightPlan` tool writes from the navlog it
computed: aircraft, departure, destination, date, endurance, people on board, speed and
route. A run parked on a gate survives a reload, because the replay carries the
parked interrupt and the card comes back with it.

## The proxy

The browser uses the same-origin proxy at `app/api/b4/[...path]/route.ts` for
Navlog discovery and memory review. The allowlist in `app/lib/proxy-allowlist.ts`
permits only these requests.

| Method | Path |
| --- | --- |
| GET | `/agents/%2Fnavlog%23agent` |
| POST | `/store/items/search` |
| GET | `/store/items` |
| POST | `/store/items/approve` |
| DELETE | `/store/items` |

The proxy checks the request body, address and headers. Search is limited to
candidates under `["b4", "memory"]`. With `B4_INTERNAL_TOKEN` configured,
individual reads and decisions require the demo owner cookie. Delete also requires
the current candidate's `ETag` as `If-Match`. A changed candidate needs a fresh
decision.

Before approval the page saves the address, inspected revision, one UUID
`Idempotency-Key` and the advertised receipt window in `sessionStorage` for
this browser tab and reviewer session. Reloading within the window recovers a
lost acknowledgement using that same request and checks the current canonical
memory. After expiry, the page checks the original address again and leaves
any remaining proposal for a fresh decision.

Anything else — a path that is not listed, or a listed path with the wrong method — is
rejected with **403** and never forwarded. Thread history is not on the list: the
runner reads it server to server. Running, resuming, and cancelling a thread go through
CopilotKit's own runtime route. The one thing the page learns about a thread directly
is whether it may open it, from `app/api/threads/[id]/route.ts`, which reads
`GET /threads/:id` server to server and passes back only the status (see
[Thread history](#thread-history)).

## Memory review

Memory mode (`app/components/MemoryPanel.tsx`) is **candidates only**. The sidebar's
Memory toggle opens it: on desktop it replaces the map column, on a phone it replaces the
current panel, and it lists every candidate waiting. It shows what the agent proposed with `remember()` and
offers two decisions per candidate. **Approve** reports when a new record replaces
an earlier memory or matches one already stored. **Delete** permanently removes
the reviewed candidate. The sidebar's Memory badge counts
what is waiting. With no candidates the mode shows an empty state, plus the one line
reporting the outcome of the decision you just made, or a load failure. It
cannot browse, search, or edit stored memories — that is still `b4 memory list` and the
rest of the `b4 memory` CLI.

## Running

This demo needs a real model API key. There is no keyless or mock demo mode.

```bash
pnpm install
pnpm build                           # build the B4.run packages this app uses through dist
cd examples/navlog
cp server/.env.example server/.env   # set OPENAI_API_KEY here — the server needs it, not this app
pnpm dev                             # server on :3002, web on :3010
# open http://localhost:3010
```

`web/.env.example` sets `B4_SERVER_URL` (default `http://127.0.0.1:3002`); copy it to
`web/.env` if your server listens elsewhere. Its other variables are for the deployed
demo (see [Deploy](#deploy-vercel)) and stay unset locally.

`pnpm --filter @b4run/ag-ui test` renders the cards on the server and checks their
schemas and bounds. Here, `typecheck` / `build` verify the CopilotKit/AG-UI wiring
compiles and the Next.js app builds. The repository's generated-app lane
(`test/generated/run-generated-navlog-activation.test.ts`) scaffolds this app with
`create-b4-app --template navlog` through npm and drives it in a browser against
scripted model turns, which proves the wire path without a key.
`pnpm --filter @b4-example/navlog-web test:e2e` drives the real page in a browser to
verify V2 transport selection. None of these checks exercises a live model; this
client intentionally has no demo/mock mode.

## Restyling it

`app/styles/tokens.css` is the file to edit first. The whole palette is defined there as
CSS variables and re-exported as Tailwind tokens via `@theme inline`, which is why the
app's utilities read `bg-wb-surface`, `border-wb-border`, `text-wb-muted`, `rounded-wb`,
`font-sans`. Change a `--wb-*` value and the activity-card tokens, CopilotChat's tokens
and every utility move together. The same file holds the single focus ring (`wb-focus`).

The rest of the styles sit beside it in `app/styles/`, one file per part of the app.
`app/theme.css` is the single entry `app/layout.tsx` imports: it loads Tailwind, then
those files in cascade order, which is behavior (the motion rules must follow the
transitions they switch off, the print rules the screen rules they undo), so a new file
goes where its rules need to sit, not alphabetically.

| File | What it styles |
|---|---|
| `tokens.css` | The palette, Tailwind tokens, focus ring, layout and status tokens, and the activity kit's and CopilotChat's tokens mapped onto the palette |
| `map.css` | Leaflet's tiles and controls, the route line, waypoint and station markers and their labels |
| `layout.css` | The one-pane window, panels, header and list rows, the sidebar, tooltips, tabs, buttons, the phone's tab bar and drawer |
| `status.css` | Flight-category and hazard chips, the verdict pill, card and strip, and the totals tiles |
| `navlog.css` | The legs: the plain table and the pretable grid skin |
| `brief.css` | The planning brief and the brief kit (`app/brief/`) |
| `motion.css` | The sheet and dock transitions, and reduced motion |
| `print.css` | The sheet alone on one landscape page |
| `typography.css` | The wordmark (`.wb-wordmark`) and the `.wb-prose` rules for rendered markdown |
| `map-overlays.css` | The route bar and a marker's weather panel |
| `chat-dock.css` | CopilotKit's composer inside the dock, and the dock's signal colors |

The look follows [LiveLoveApp](https://liveloveapp.com)'s design rules: Hanken Grotesk
and JetBrains Mono (loaded with `next/font/google` in `app/layout.tsx`), ink `#0d0d0d`
plus one cobalt accent `#002fa7` used for links, the focus ring, the selected thread, the selected map leg and the selected navlog row,
pill buttons, solid fills. The app is light only. The flight-category, verdict and
status colors are the one exception to the single accent: they are data, shown only as
labelled chips and dots. `app/design-rules.test.ts` fails the test suite on uppercase,
positive letter-spacing, gradients, shadows, glass, a dark scheme, or any Google font other than those two.

`tokens.css` also holds the map workbench's tokens: `--wb-nav-width`, `--wb-sheet-max`
and `--wb-gutter` for the layout, `--wb-route` for the route line, and the `--wb-cat-*`
flight-category colors the chips and the markers share. The filter that turns the map
tiles grey is in `map.css`.

The plan and subagent steps are **not forks**. They are the packaged
`@b4run/ag-ui/react` components `B4Activity` renders (`TurnActivity` and its steps),
themed through the `--b4-activity-*` tokens in `app/styles/tokens.css` and extended per tool in
`app/components/StepViews.tsx` — validation, bounds, and layout stay in the package
where they are tested. The package's CSS is unlayered and Tailwind's utilities are not,
so a utility cannot override a property the package stylesheet sets; use the tokens for
those.

## Test coverage

`pnpm --filter @b4-example/navlog-web test` runs the Vitest suites. Each test sits
next to the module it covers (`route-draft.ts` and `route-draft.test.ts`), and the
modules split two ways: React components in `app/components/`, everything else
(selectors, hooks, contexts, class helpers) in `app/lib/`, with the route map's
Leaflet layers, marker icons and label placement together in `app/lib/map/`.

- **Routes and proxy:** the CopilotKit runtime, memory proxy, waypoint search, thread
  access and admin routes, the allowlist and the proxy guards.
- **Shell and chat:** the thread source, the thread access check and the thread rail, the sidenav and its
  remembered state, the chat (attachments, echo stripping, approval gating), the
  step views, drop notices, the connect screen, the memory panel, media parts, the
  shell's thread-switch and server-probe behaviour, and the desktop and phone layouts.
- **Brief kit** (`app/brief/*.test.*`): the schema, the components, the parser and
  `BriefRenderer`, plus the brief contract (`app/lib/brief-contract.test.ts`) and the
  verdict (`app/lib/verdict.test.ts`).
- **Map and sheet:** the navlog selectors, the forecast reader, route geometry, label
  collision placement (`app/lib/map/labels.test.ts`), the route map's markers, layers
  and draft rules (`app/lib/map/`), `RouteMap` itself over a fake Leaflet
  (`RouteMap.test.tsx`: which layers it adds and how its markers answer), the
  marker panel, the route bar and its draft, the waypoint search ranking, formatting,
  the navlog grid, table and sheet, the Weather tab and its role grouping, the verdict
  card and the flight plan block.
- **Design rules** (`app/design-rules.test.ts`): see [Restyling it](#restyling-it).

The navlog fixture (`SAMPLE_NAVLOG` in `app/lib/test-fixtures.ts`, imported only by
tests) is the server's own `computeNavlog` output, not
hand-written numbers. `typecheck` and `build` prove the CopilotKit/AG-UI wiring
compiles. The activity components themselves are tested in `@b4run/ag-ui`.

The model-free `test:e2e` browser test proves the V2 transport begins with
`GET /api/copilotkit/info` rather than the legacy single-endpoint `POST`.

To smoke-test a live run, start both processes with a real `OPENAI_API_KEY` in
`server/.env`, type `KPAO SNS KSBA` in the route bar and press **Plan**: the plan, the
performance subagent and the tool steps stream into the chat, the route and its weather draw on the map, the
navlog sheet fills in, and the brief renders. Ask it to file the plan to see the
approval card, and reload mid-approval to see it come back. The same run works
against the [live demo](https://navlog-web.vercel.app).

## What it does not do yet

- **The map needs the network.** Tiles come from `tile.openstreetmap.org` under the
  OpenStreetMap tile usage policy, which suits development and light use, not heavy
  production traffic; point the `L.tileLayer` URL in `RouteMap.tsx` at your own provider
  before you ship. Offline, the map is blank and the route, markers and labels still
  draw on it. It opens on the continental US until a navlog arrives.

- **Threads are local to the browser.** The sidenav keeps its own list in `localStorage`
  (`app/lib/thread-source.ts`) because the B4.run server cannot enumerate threads. The
  list is not shared across browsers, devices, or profiles, and clearing site data
  clears it — the server still holds the conversations, but this client would no longer
  know their ids. Clearing only the cookie leaves rows the server refuses; each is
  removed when opened (see [Thread history](#thread-history)).
- **Restores replay stored events.** Only what the checkpoint stores comes back:
  messages, the turns (plan, subagents, tool steps), attachments and tool media, and a
  parked approval. Notices for parts the model never saw do not return.
- **Memory review is candidates only** — see above. No browsing, searching, or editing.
- **A connection loss costs you your draft.** When a probe finds the B4.run server down,
  the connect screen replaces the whole shell — which unmounts the chat input, so anything
  typed but not sent is gone when the server comes back.

## Security caveat

Same as the server: tools run against the workspace with real network and filesystem
access as configured. Do not point untrusted users at a local run of this example.

The allowlist bounds WHICH routes are reachable, not WHO may reach them. Who is the
server's job: `server/src/thread-access.ts` makes every thread owned by the principal
that created it, and `server/src/auth.ts` resolves that principal. Locally (no
`B4_INTERNAL_TOKEN`) one local principal owns everything, so anything that can reach
this Next app can read any thread by its id and delete memory candidates; run it only
on a machine you are the sole user of. The deployed demo turns the guards below on.

## Deploy (Vercel)

The live demo runs this client on Vercel in front of the server on Railway (see
[`../server/README.md`](../server/README.md#deploy-railway)).

**Project.** Import the `cacheplane/b4run` repository, set the Root Directory to
`examples/navlog/web`, and turn on "Include source files outside of the Root
Directory". `vercel.json` builds the client and the workspace packages it uses from
the repository root (`pnpm turbo run build --filter=@b4-example/navlog-web...`), and
`scripts/vercel-ignore-build.sh` skips preview builds when nothing the client is built
from changed. `factory/*` branches never build. It also gives the CopilotKit route an
800-second `maxDuration`: a plan streams through that one request for several minutes,
and Vercel's 300-second default cuts it mid-run. 800 is the Pro limit; on Hobby, lower
it to 300.

**Variables** (the same list as `.env.example`):

| Variable | Purpose |
|---|---|
| `B4_SERVER_URL` | The Railway service's public URL. |
| `B4_INTERNAL_TOKEN` | The same secret as the server's, at least 32 characters. |
| `B4_DEMO_ORIGINS` | The site's own origin(s), comma-separated. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | The rate limiter's store. |
| `B4_DEMO_ADMIN_TOKEN` | The demo owner's secret: long and random (`openssl rand -base64 32`). Shorter than 32 characters and the owner route stays a 404. |

**The guards** (`app/lib/proxy-guard.ts`, applied by both proxy routes before anything
is forwarded):

1. **Origin.** With `B4_DEMO_ORIGINS` set, a browser call from another origin gets 403.
2. **Visitor.** Every browser gets an HTTP-only visitor cookie (`__Host-b4_visitor`
   when deployed), and its id is forwarded as `X-B4-Visitor`. The server makes each
   thread owned by the visitor that created it, so one browser cannot read another's
   conversations.
3. **Rate limit.** Counted twice, per visitor id and per client IP, so clearing the
   cookie does not reset it. A run (a CopilotKit POST) draws on a tight bucket, ten a
   minute. GET requests and all review operations share a budget of 120 a
   minute. The IP is `X-Real-IP`, else the first `X-Forwarded-For` hop, which Vercel's
   edge sets; behind a proxy that passes client-supplied forwarding headers through,
   the IP key is forgeable and only the visitor key holds. Without Upstash, or
   when it errors, the limiter is skipped: the proxy fails open rather than take the
   demo down.
4. **Token.** Every upstream call carries `B4_INTERNAL_TOKEN`; the server refuses any
   call without it.

With none of these variables set, as in local development and the test lanes, the
only effect is the visitor cookie and header, which a server without a token ignores.

**Memory approval is the owner's.** Long-term memory is shared by the whole demo: any
visitor's agent may propose a memory, and the proposed candidates are visible to every
visitor in the memory panel, but only the demo owner may approve or delete one. Visit
`/api/admin?token=<B4_DEMO_ADMIN_TOKEN>` once to make your browser the owner: it sets an
HTTP-only owner cookie holding an HMAC of the token, never the token itself. Everyone
else gets the panel's "reserved for the demo owner" message. With `B4_DEMO_ADMIN_TOKEN`
unset the route is a 404.
