# {{appName}} — server

A VFR flight planner for a Cessna 172N, built with [B4.run](https://github.com/cacheplane/b4run).
Ask for a flight; it looks up performance in the 1978 172N POH tables, computes
the navlog in code with its weather facts from live aviationweather.gov and NOAA
forecast data (no key), narrates those facts, and files an ICAO flight plan only when you ask and
a person approves.
Live planning uses a real OpenAI model and API key; the unit tests and evals
are keyless.

Requires Node.js 24 or later and npm 11.

## Run it live

Everything below runs from the app root — the directory above this one, where
`npm install` links both workspace packages. The root scripts delegate here.

```bash
npm install
cp server/.env.example server/.env
# Add a real OPENAI_API_KEY to server/.env
npm run verify
npm run dev:server     # B4.run dev server on http://127.0.0.1:3002
```

Ask the planner for a flight — it plans, dispatches the `performance`
subagent, computes the navlog and its forecast, and streams back a brief:

```bash
curl -N "http://127.0.0.1:3002/agui/%2Fnavlog%23agent" \
  -H 'accept: text/event-stream' \
  -H 'content-type: application/json' \
  -d '{"threadId":"t1","runId":"r1","state":{},"tools":[],"context":[],"forwardedProps":{},
       "messages":[{"id":"1","role":"user","content":"Plan a VFR flight from KSTP to KRST at 4500 feet, departing 1400Z, in N738ZU (172N, 2400 RPM, 50 gal usable)."}]}'
```

That's the [AG-UI](https://github.com/ag-ui-protocol/ag-ui) endpoint (`/agui/<route>`).
Alongside text, tools, and interrupts, it emits standard replacement `b4.plan`
activity snapshots for valid planning, and AG-UI 1.0 `SUBAGENT_STARTED/FINISHED/ERROR`
events, with the child's own events tagged `subagentRunId`, for each `task`
dispatch. The plan activity is the whole presentation of the root `writeTodos`
call behind it: a call whose activity was emitted produces no root tool events,
while every other tool is unchanged.

The **web UI** over this endpoint is the sibling [`web/`](../web) package — the
B4.run Workbench: the streamed plan and brief, each turn's activity, suggestion
prompts, a route bar for typing a route on the map, the flight-plan approval,
and memory-candidate review. Start it with
`npm run dev:web` from the app root. If you write your own client instead, do
not hand-build the activity view — `@b4run/ag-ui/react/copilotkit` ships it: a React
client wraps CopilotKit's `<CopilotChat>` in `B4Activity` and spreads
`useB4ChatSlots()` onto it, so each turn renders its plan, tool steps and
subagents, and a parked approval renders as a card.
That is what `web/` does, and the
[Flight planner web UI](https://b4.run/docs/recipes/flight-planner-web-ui)
recipe walks through building one.

Separately, `npx b4 inspect --cwd server` opens the
[B4.run Inspector](https://b4.run/docs/inspector) — a browser UI over this
app's live memory store, already installed here as a devDependency.

## Check it without a key

```bash
npm run typegen    # write server/.b4/b4.generated.d.ts
npm run check      # validate routes, tools, and configuration without writing files
npm run typecheck  # validate TypeScript
npm test           # keyless unit tests of the math, tables and parsers
npm run eval       # quality evals (scripted fixtures)
npm run memory:list
```

These commands provide keyless confidence in the starter; the fixtures are
test assets, not a keyless product demo. The eval replays scripted model turns,
but the tools still run, so `computeNavlog` reaches aviationweather.gov and
NOAA's forecast server. To run evals against a real model, add `--live` (for example, `npm run eval -- --live`).

`computeNavlog` and the weather tools call the aviationweather.gov Data API,
which needs no key and is cached in-process for five minutes. Set `B4_AWC_BASE_URL` in `server/.env`
to point them at a local stub instead.

The winds aloft come from NOAA's Global Forecast System (GFS) through the NOMADS
GRIB filter: a small GRIB2 file for the area of the route, read by
`src/lib/grib2.ts`, with the wind interpolated to the cruise altitude at the
nearest grid point, every quarter of a degree, from the nearest three-hour step,
so a leg can use a forecast up to 90 minutes off. (The text winds tables that
aviationweather.gov served were discontinued in November 2026.) The filter needs
no key either. NOAA asks for ten seconds between requests, so the client waits
that long and keeps each answer for an hour; a flight usually needs one or two.
The wait is per process, so several instances do not share it. When the line is
longer than about 45 seconds the tool says so instead of waiting.
GFS is a forecast model, not an aviation product: get a standard briefing before
a real flight. When no winds forecast is available `computeNavlog` fails and says
so, and never assumes calm air. Set `B4_GFS_BASE_URL` to use a local stub, such
as one that answers with `scripts/stub-winds.mjs`.

## Build and start the artifact

```bash
npm run build
npm start
```

Run these in order: `build` writes the configured deployment artifacts, then
`start` loads `server/.env` when present and serves
`server/.b4/build/server.mjs`. `start` does not build the app for you.

## The tour — where each capability lives

| Capability | File | What it shows |
|---|---|---|
| Agent route | `src/app/navlog/index.ts` | the flight-planning coordinator; it narrates the weather facts `computeNavlog` returns and never recomputes them |
| Tools + typegen | `src/tools/` | `resolveDeparture`, `lookupAirport`, `lookupNavaid`, `findRouteStations`, `getMetar`, `getTaf`, `getWindsAloft`, `getAdvisories`, `computeNavlog`, `fileFlightPlan`, `readDoc`, `renderChart`; `computeNavlog` returns the navlog with a `forecast` block (categories now and at each airport's time, winds per leg at the time it is flown, advisories, coverage and the verdict floor); the tools take identifiers and the pilot's choices, never a coordinate or a navlog figure another tool returned (see below); `b4 typegen` writes their generated types |
| Pure logic | `src/lib/` | great-circle and wind math, POH tables, the navlog core, the forecast rules in `forecast/`, the ICAO flight plan, the GRIB2 reader and winds-aloft grid, the route corridor `findRouteStations` filters on |
| Waypoint snapshot | `data/navaids.json`, `scripts/build-waypoints.mjs` | navaids for `lookupNavaid` and the web route bar's waypoints, built from OurAirports; see below |
| Winds-aloft stand-in | `scripts/stub-winds.mjs` | answers the winds request with a GRIB2 file of any wind you like, for tests and offline runs; `test/fixtures/winds/` holds captured responses |
| Subagent | `src/app/navlog/subagents/performance/` | POH lookups, scoped to its own tools, dispatched via `task({ subagent, input })` |
| Planning | `src/app/navlog/plan.md` | seeded checklist becomes the thread's todos |
| Memory | `workspace/AGENTS.md`, `memory.md`, `memory.ts` | prompt memory plus typed `recall`/`remember` for the pilot's own aircraft facts and preferences, which override the `aircraft/c172n.md` baseline |
| Skills | `src/app/navlog/skills/` | `brief-weather` (narrating the computed forecast), `poh-lookup` |
| HITL approval | `src/app/navlog/index.ts` (`tools.approve`) | `fileFlightPlan` asks a person before every call (`allowAlways: false`: no "Always allow"), showing the plan the server built from the computed navlog |
| Workspace | `workspace/` | POH and regulation excerpts, saved navlogs, recorded flight plans, behind a path-jail; `AGENTS.md`, `aircraft/`, `poh/` and `regs/` are read-only via `b4.config.ts` |
| Persistence | (default) | threads survive a restart (SQLite) |
| Tests | `test/` | keyless unit tests of `computeNavlog`, the tables, the parsers and the tools |
| Evals | `src/app/navlog/evals/` | `defineEval` + scorers + a gate; the scripted runs it replays are in `navlog-quality.fixtures.ts` |

Tests sit in `test/` rather than next to the code, because B4.run loads every
`.ts` file in `src/tools/` as a tool: a test placed there would load as one.
The web client, which has no such rule, keeps each test beside its module.

## Code carries the values, not the model

A model that copies a number from one result into the next call can change a
digit, and nothing after it can tell. So no tool here takes a coordinate, a wind
or a navlog figure another tool returned:

- `computeNavlog` takes the route's identifiers, the altitude, the departure in
  the pilot's words and any aircraft facts the pilot gave. It looks up every
  coordinate, elevation and variation itself (`src/lib/waypoints.ts`), fills in
  the demo aircraft for the rest, and saves the table to `reports/`. An
  identifier with no record is an error. It refuses more fuel than a 172N's
  tanks hold, and more than four seats' worth of people.
- A route takes up to four points between its ends. The approval card's title
  holds 120 characters, and every item of the plan has to fit in it.
- It returns a `navlogId` and remembers the navlog for that conversation
  (`src/lib/thread-navlogs.ts`). `fileFlightPlan` and `renderChart` take that id.
- `fileFlightPlan` builds every ICAO item from the remembered navlog. The pilot
  can change only people on board and remarks. The card's title shows every item
  code built, and its Remarks row shows the remarks as they will be filed. The
  tool refuses a NO-GO verdict floor, an id from another conversation, a
  departure that has passed, and a navlog computed 60 minutes ago or more:
  METARs are issued hourly, so by then there is likely a newer one.
- A three-character airport such as `1D7`, or a tail number the form does not
  take, can be planned but not filed. A note in the `forecast` block says so.

These checks run when the approved call runs, so the approval card can still
appear for a plan that is then refused. The route tells the model not to ask in
the first place when the floor is NO-GO.

Remembered navlogs are in the process's memory. After a restart, or on another
instance, the tools ask for the navlog to be computed again; keep them in your
database if you run several instances. Deleting a conversation does not remove
its navlogs; they are forgotten after the conversation has been idle for a day. The floor knows only its own rules (flight
category, reserve, icing, convection, gusts, wind shear, turbulence and freezing
level): it
does not check runway length, crosswind or terrain. The model still writes the
brief, so its prose can misstate a number that the navlog has right.

## The waypoint snapshot

`lookupNavaid` reads `data/navaids.json`, and the web client's route bar
searches `../web/data/waypoints.json`: US airports and VOR, VOR-DME, VORTAC,
NDB and NDB-DME navaids. aviationweather.gov's navaid endpoint returns nothing,
so both files are built from [OurAirports](https://ourairports.com/data/)
(public domain) and committed with the date they were built. They are
community data for planning practice, not for navigation.

To refresh them, download `airports.csv` and `navaids.csv` (the URLs are in the
header of `scripts/build-waypoints.mjs`), then run from this directory:

```bash
node scripts/build-waypoints.mjs <airports.csv> <navaids.csv>
```

It writes both files and stamps today's date (UTC), or the date given with
`--date YYYY-MM-DD`.

`findRouteStations` is the other half of the en-route weather: it asks
aviationweather.gov for the METAR stations around each leg, keeps up to 6
within 25 nm of the course (not the route's own airports), and orders them by
distance along the route; `computeNavlog` takes their ids and adds their METARs
and TAFs to its forecast.

## Memory review

This scaffold uses candidate memory writes. When the agent calls `remember`,
the memory is saved for review instead of becoming active immediately.

```bash
npm run memory:list
npm run memory:approve -- <memory-id>
```

`npm run memory:approve` wraps `b4 memory approve`; use either form when
you want to promote a candidate into active recall.

## Make it yours

This is a starter — extend the parts you want and delete the rest:

- **Swap the aircraft:** replace `workspace/poh/*.md` and `src/lib/poh-tables.ts`
  together, and `workspace/aircraft/c172n.md` with the baseline in
  `src/lib/aircraft.ts`; `test/corpus-sync.test.ts` keeps each pair equal.
- **Add tools:** drop a file in `src/tools/` for shared tools or
  `<route>/tools/` for route-local tools, then run `npm run typegen` followed by
  `npm run check`.
- **File for real:** `fileFlightPlan` records the FPL message in the workspace;
  send that message to your filing service instead, and keep its
  `tools.approve` entry (`allowAlways: false`, so every filing asks a person).
- **Enable summarization:** uncomment the `summarization` block in
  `b4.config.ts` once your threads get long.
- **Throw it away:** delete `src/app/navlog/` and start from a single
  `index.ts` — the toolchain (`typegen`/`check`/`build`/`test`/`eval`) still works.
