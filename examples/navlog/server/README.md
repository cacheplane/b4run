# Navlog demo — server

The flagship [B4.run](https://github.com/cacheplane/b4run) example: a VFR flight
planner for a Cessna 172N. It looks up performance in the 1978 172N POH tables,
computes the navlog in code together with its weather facts from live
aviationweather.gov and NOAA forecast data (no key), narrates those facts, and files an ICAO
flight plan only when the pilot asks and a person approves. Live planning uses a real model and API key; the unit tests
and evals are keyless.

## Run it

```bash
pnpm install                 # from the repo root
pnpm build                   # build B4.run packages before commands that use dist
pnpm --filter @b4-example/navlog-server exec b4 typegen  # write generated types
pnpm --filter @b4-example/navlog-server check   # validate routes, tools, and config
pnpm --filter @b4-example/navlog-server test    # keyless unit tests of the math, tables and parsers
pnpm --filter @b4-example/navlog-server eval     # quality evals, keyless (scripted fixtures)
pnpm --filter @b4-example/navlog-server memory:list
```

To run against a real model, set `OPENAI_API_KEY` and add `--live`
(e.g. `pnpm --filter @b4-example/navlog-server eval -- --live`). The keyless
path replays scripted model turns, so evals are deterministic and need no API
key; the tools still run, so `computeNavlog` and the weather tools reach
aviationweather.gov and NOAA's forecast server.

`computeNavlog` and the weather tools call the aviationweather.gov Data API,
which needs no key and is cached in-process for five minutes. Set `B4_AWC_BASE_URL` to point them at a
local stub instead.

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

## Run the live web client

The current Next.js/CopilotKit client streams the plan, renders tool calls,
handles the flight-plan approval, offers suggestion prompts, plans a route typed
into the map's route bar, and reviews memory candidates. After the root install and build above, run from `examples/navlog`:

```bash
cp server/.env.example server/.env   # add a real OPENAI_API_KEY
pnpm dev                             # B4.run server on :3002, web client on :3010
```

Open `http://localhost:3010`. The key stays on the B4.run server; see
[`../web/README.md`](../web/README.md) for the architecture and smoke checklist.

## The tour — where each capability lives

| Capability | File | What it shows |
|---|---|---|
| Agent route | `src/app/navlog/index.ts` | the flight-planning coordinator, which narrates the computed weather facts |
| Tools + typegen | `src/tools/` | `resolveDeparture`, `lookupAirport`, `lookupNavaid`, `findRouteStations`, `getMetar`, `getTaf`, `getWindsAloft`, `getAdvisories`, `computeNavlog`, `fileFlightPlan`, `readDoc`, `renderChart`; `computeNavlog` times each leg, takes the winds-aloft forecast for the time it is flown and returns a `forecast` block (each airport's category now and when you are there, the advisories and their relevance, coverage and the verdict floor); the tools take identifiers and the pilot's choices, never a coordinate or a navlog figure another tool returned (see below); `b4 typegen` writes their generated types |
| Pure logic | `src/lib/` | great-circle and wind math, POH tables, the navlog core, the forecast rules (`src/lib/forecast/`: flight category, TAF at a time, advisory relevance, coverage, winds per leg, the verdict floor), the ICAO flight plan, the GRIB2 reader and winds-aloft grid, the route corridor `findRouteStations` filters on |
| Waypoint snapshot | `data/navaids.json`, `scripts/build-waypoints.mjs` | navaids for `lookupNavaid` and the web route bar's waypoints, built from OurAirports; see below |
| Winds-aloft stand-in | `scripts/stub-winds.mjs` | answers the winds request with a GRIB2 file of any wind you like, for tests and offline runs; `test/fixtures/winds/` holds captured responses |
| Subagents | `src/app/navlog/subagents/` | `performance`, scoped to its own tools, dispatched via `task({ subagent, input })` |
| Planning | `src/app/navlog/plan.md` | seeded checklist becomes the thread's todos |
| Memory | `workspace/AGENTS.md`, `memory.md`, `memory.ts` | prompt memory plus typed `recall`/`remember` for the pilot's own aircraft facts and preferences, which override the `aircraft/c172n.md` baseline |
| Skills | `src/app/navlog/skills/` | `brief-weather` (how to narrate the computed forecast), `poh-lookup` |
| HITL approval | `src/app/navlog/index.ts` (`tools.approve`) | `fileFlightPlan` asks a person before every call (`allowAlways: false`: no "Always allow"), showing the plan the server built from the computed navlog |
| Workspace | `workspace/` | POH and regulation excerpts, the aircraft baseline, saved navlogs, recorded flight plans; `AGENTS.md`, `aircraft/`, `poh/` and `regs/` are read-only via `b4.config.ts` |
| Persistence | (default) | threads survive a restart (SQLite) |
| Tests | `test/` | keyless unit tests of `computeNavlog`, the forecast rules, the tables, the parsers and the tools |
| Evals | `src/app/navlog/evals/` | `defineEval` + scorers + a gate; the scripted runs it replays are in `navlog-quality.fixtures.ts` |

The tests live in `test/`, named for what they cover (`src/lib/wind.ts` is tested in
`test/wind.test.ts`), not beside the code: B4.run loads every `.ts` file in
`src/tools/` as a tool, so a test file there would be loaded as one, and a
single `test/` folder keeps the rule the same for `src/lib/`. The web client
keeps its tests next to its modules instead; see its README.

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
distance along the route. The coordinator passes their ids to `computeNavlog`,
which adds each station's METAR and TAF to the `forecast` block.

## Memory review

This app uses candidate memory writes. When the agent calls `remember`, the
memory is saved for review instead of becoming active immediately.

```bash
pnpm --filter @b4-example/navlog-server memory:list
pnpm --filter @b4-example/navlog-server memory:approve -- <memory-id>
```

## Deploy (Railway)

The live demo runs this server on Railway behind the web client on Vercel
(see [`../web/README.md`](../web/README.md#deploy-vercel)). Two files are
deployment-only and are not part of the scaffold:

- `main.mjs`, the production entry. It loads the `b4 build` output exactly as
  the generated `.b4/build/server.mjs` does, then adds two things. With
  `DATABASE_URL` set, the checkpointer, threads and permissions stores move to
  Postgres (`@b4run/postgres-storage`). With `B4_INTERNAL_TOKEN` set, every
  request except `GET /healthz` and `GET /readyz` must carry that token in `X-Internal-Token`,
  which only the web proxy has, and anything else gets 401. With neither set it
  behaves like `b4 start`.
- `Dockerfile.railway`, a multi-stage build from the repository root: it
  installs the server and its workspace packages, builds them from source, and
  runs `b4 build`.

**Railway service.** The service is not connected to GitHub (Railway has
deprecated `railway.json` config-as-code, and its GitHub App is not installed
on this repository). Its settings live on the service itself: Dockerfile path
`examples/navlog/server/Dockerfile.railway` with the repository root as the
build context. Set its deployment healthcheck path to `/readyz` with a 120 s
timeout, keeping restart on failure up to three times. The Postgres template
in the same project injects `DATABASE_URL`. Railway's
[deployment healthcheck](https://docs.railway.com/deployments/healthchecks)
must pass before traffic switches; changing the workflow's final probe does
not change that service setting.

`GET /healthz` is process liveness and keeps its compatible `{ status: "ready" }`
body without checking stores. The Docker `HEALTHCHECK` stays on `/healthz`.
`GET /readyz` checks the coordinator, checkpointer, permissions, threads and memory backends.
It returns 200 with `status: "ready"` when all answer, or 503 with
`status: "not_ready"` and named checks when a dependency fails. Its response is
not cached. Both GET probes are public; other routes and methods still require
the proxy token and the runtime's existing authentication.

**Deploys** come from `.github/workflows/deploy-navlog.yml`, the same shape as
threadplane's Railway workflows: on a push to `main` that touches the server,
a workspace package, or the docs the CLI bundles, it uploads the checkout with
the Railway CLI under a project token (`RAILWAY_NAVLOG_TOKEN`, scoped to the
demo's project and environment), follows the deployment it created until
Railway reports success, and probes `/readyz` for dependency readiness. A build,
boot or readiness failure fails
the workflow instead of hiding behind the last good image. `workflow_dispatch`
redeploys `main` by hand.

**Variables.**

| Variable | Purpose |
|---|---|
| `B4_INTERNAL_TOKEN` | The secret shared with the web project. At least 32 characters (`openssl rand -base64 32`); `main.mjs` refuses to boot with a shorter one. |
| `DATABASE_URL` | Injected by the Postgres plugin. Durable threads, checkpoints, permissions and memory (Postgres + pgvector). |
| `OPENAI_API_KEY` | A dedicated key with a monthly spend cap. With `DATABASE_URL` also set it turns on vector recall. |
| `B4_PG_SCHEMA`, `B4_PG_TABLE_PREFIX` | Optional; default `public` and `b4`. |
| `B4_ALLOW_UNGUARDED` | Leave unset. See below. |

**Fail closed.** When `DATABASE_URL` or any of `RAILWAY_ENVIRONMENT`,
`RAILWAY_ENVIRONMENT_NAME` and `RAILWAY_ENVIRONMENT_ID` is set and
`B4_INTERNAL_TOKEN` is not, `main.mjs` refuses to boot rather than serve every
runtime route to anyone who finds the URL. `src/auth.ts` checks the token too,
so Store requests, runs and thread routes also require the token and visitor
ID behind a plain Node entry. Set `B4_ALLOW_UNGUARDED=1` only if an
unguarded server is really what you mean.

**Visitors.** Behind the proxy each browser is its own principal: the proxy
mints a visitor id into a cookie and forwards it as `X-B4-Visitor`, and
`src/auth.ts` (which resolves the caller) and `src/thread-access.ts` make every thread
owned by the visitor that created it. Without `B4_INTERNAL_TOKEN` (`b4 dev`, the
tests, the evals) one local principal owns everything, so none of this changes
local development. Because the thread-access policy cannot ship to LangSmith,
`b4.config.ts` builds the `node` target only.

**Memory is shared.** Long-term memory is one store for the whole demo. Any
visitor's agent may propose a memory, and the proposed candidates are visible
to every visitor in the memory panel; only the demo owner can approve or reject
one (see the web README). Approved memories are the pilot's own aircraft facts and
preferences, which override the `aircraft/c172n.md` baseline.

**What does not survive a redeploy.** Reports and recorded flight plans the
agent writes under `workspace/`, and "Always allow" approval grants (they stay
in SQLite on the container disk). Filing never has one: the route approves
`fileFlightPlan` with `allowAlways: false`, so one visitor cannot approve
filing for everyone; every call asks. The navlog itself lives in the Postgres
checkpoint, which the Workbench reads back from the thread.

**Run the production entry locally.**

```bash
pnpm --filter @b4-example/navlog-server build   # b4 build: writes .b4/build
cd examples/navlog/server
B4_INTERNAL_TOKEN="$(openssl rand -base64 32)" DATABASE_URL=postgres://… node main.mjs
```

`pnpm --filter @b4-example/navlog-server test:deploy` builds and then boots
`main.mjs` to check the guard, the visitor isolation and the fail-closed boot.
It is a manual, local lane: it is not part of `test` and CI does not run it.

The image builds and runs locally too:

```bash
docker build -f examples/navlog/server/Dockerfile.railway -t navlog-server .   # from the repo root
docker run --rm -e B4_INTERNAL_TOKEN="$(openssl rand -base64 32)" -p 8000:8000 navlog-server
```
