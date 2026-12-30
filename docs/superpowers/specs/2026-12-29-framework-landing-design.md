# Framework landing page: design

Date: 2026-12-29. Owner: Brian Love. Status: awaiting approval.

Rebuilds `b4.run/framework` from the ground up, on the pattern of Threadplane's
home page. It follows the B4 Family identity in
`docs/brand/website-design-system.md` and the film rules in the "Home film"
section of `2026-12-28-b4run-family-redesign-design.md`.

## Why

The home page now sells Agent Workspace. `/framework` is the only landing page
for the open-source framework, and an audit on 2026-12-29 found that it does
not say what the framework is: the headline names no category, there is no code
or proof on the first screen, the strongest material starts 4,300px down, the
page is 15,500px tall on a phone, and it omits Agent Protocol, AG-UI clients,
structured replies and observability.

## The reader

A TypeScript developer who already has a working agent, usually hand-rolled on
LangGraph.js, and is outgrowing it: tools, approvals, state, tests and deployment
have piled up around the agent. They give the page about 30 seconds.

## What the page must communicate, in order

1. **What it is.** B4 is the TypeScript framework for production agents.
2. **How it works.** An agent is a folder; files are features.
3. **It is open.** Built on LangGraph.js, served over Agent Protocol and AG-UI,
   MIT licensed.
4. **It fits your stack.** The models, clients, storage and targets it works
   with, shown as logos directly under the hero.
5. **It covers what you hand-rolled.** Seven capabilities, each proved by a short
   film, the code, and where relevant a real Agent Workspace screenshot.
6. **You can start now.** A three-step quick start on the page.

## Goals

- A first screen that declares the product, names Agent Protocol, and shows
  motion.
- Every claim is proved on the page by code or a recording of the real thing.
- The page is the hub for the framework: each capability links to its doc page
  and, where one exists and is accurate, one blog post.
- Phone height at 375px at most 12,500px (15,517px before). The limit was 9,000px; it was
  raised because readable films and code on a phone matter more than the shorter page.

## Non-goals

- Rewriting blog posts or building a blog figure kit (separate follow-up; see
  "Follow-ups").
- Changing the home page, docs or API reference.
- A live, model-backed demo. Runs shown are recordings and are labelled so.
- Comparison tables naming other frameworks. The page links to the docs FAQ,
  which already answers those questions.

## Anti-goals

- A claim the packages or docs do not support. If a sentence cannot be traced to
  a doc page or source file, it does not ship.
- A logo for something B4 does not integrate with.
- Mock UI presented as the app. Agent Workspace images are real captures.
- A before-and-after hero. The owner rejected it.

## Approaches considered

1. **Rearrange the current sections** under a new hero. Rejected by the owner:
   the page should be rebuilt from what it needs to say.
2. **Before-and-after spine** ("your agent file, as a folder"). Rejected by the
   owner.
3. **Threadplane home pattern** (chosen): declarative hero, logos up front, one
   section per capability with film, code and screenshot, quick start,
   architecture, ownership, questions, articles.

## Page structure

Copy below is the approved direction, not final wording. The owner approves
final words. Sentence case, no eyebrows, no em dashes, one lime button per view.

### 1. Hero

- Headline: "The TypeScript framework for production agents."
- Subtitle, one line: "An agent is a folder. B4 runs it on LangGraph.js and
  serves it over Agent Protocol and AG-UI."
- Primary action: "Get started" to `/docs/getting-started` (lime).
- Install command with copy: `npm create b4-app@latest my-agent`.
- Four quick links with marks: LangGraph, Agent Protocol, AG-UI, LangSmith,
  each to its doc page (LangSmith to `/docs/deployment/langsmith`).
- Proof line: "Open source, MIT" and the current version, read from
  `packages/sdk/package.json` at build time.
- Hero film (see "Films").
- On `/framework` the header's "Download" becomes a quiet link so "Get started"
  is the only primary action in view.

### 2. Logos

Directly under the hero, four labelled rows. Each mark links to the doc page
that documents the integration. A mark appears only if listed here, and this
list is checked against the packages before launch:

- **Models:** OpenAI, Anthropic, Google, Mistral, Groq, xAI, Ollama, OpenRouter
  (the eight built-in providers in
  `packages/langchain/src/chat-model-factory.ts`). OpenAI ships installed; the
  others are optional peer packages, and the row says so in a short note.
- **Clients:** Agent Protocol, AG-UI, CopilotKit, React, Angular, Agent
  Workspace.
- **Storage:** SQLite, Postgres, pgvector.
- **Runs on:** LangSmith, Node, Hono, Vercel (the four build targets), then
  Docker (sandbox provider) and Kubernetes (sandbox provider and the `b4-app`
  Helm chart, which deploys the Node image).

Marks are monochrome ink where the owner's brand rules allow recolouring, and
the official mark otherwise. Each has a text name beside it, so the row reads
without the image. Third-party marks are used only to name what B4 integrates
with.

### 3. Capabilities: "Everything around the agent, in the folder."

Seven sections, alternating sides at desktop, stacked on phones. Each has a
one-word title, at most two sentences, a film, a code panel, and links. Titles
and claims:

| Title | Claim | Film | Code | Screenshot |
|---|---|---|---|---|
| Files. | A folder is a route. A file in `tools/` is a tool: its name, comment and type are what the model sees. | A tool file is typed and saved; the tool appears. | `tools/refundOrder.ts` | none |
| Guarded. | One line makes a tool ask first. Tools can run in a per-thread sandbox. | A refund is requested, the run pauses, "Allow once", it finishes. | the `approve` line in `index.ts`, in the long form `{ tool: "refundOrder", allowAlways: false }` as in the home film, because the short form also offers "Always allow" | the app's approval card |
| Durable. | Threads, checkpoints and approvals persist in SQLite or Postgres. A run waiting on an approval resumes when you answer. Long-term memory is its own typed store. | A run pauses for approval, time passes, the answer arrives and it resumes. The owner wants the film to show the server restarting while the run waits, and the run surviving. Verify this in the storage and permissions code and with a real run before drawing it; if it does not hold, the film shows the wait and resume without a restart. | `memory.ts` | none |
| Open protocols. | Every agent is served over Agent Protocol and AG-UI, so any client that speaks them can drive it. | One agent driven from curl over Agent Protocol, a browser chat over AG-UI, and Agent Workspace. The curl call is to Agent Protocol, not the AG-UI route. | `POST /threads`, `POST /runs/stream`, the AG-UI route | Agent Workspace on a thread |
| Visible. | Agents return structured replies and typed steps, so a client can show the work, and runs are traced. | A reply renders as steps and a typed result in a client, then the same run as a trace. | a reply schema and a step contract | Agent Workspace showing the steps |
| Tested. | Recorded runs replay in tests and evals without calling a model. A live run is a local opt-in. | `npm test` replays a recording. | a harness test file from the scaffold | none |
| Shipped. | One build emits a LangSmith deployment, a Node server, a Hono app or a Vercel function. | `b4 build`, the artifacts appear. | the build command and targets | none |

Wording constraints already verified:

- Sandbox: say "per-thread sandbox on Docker or Kubernetes". Do not say network
  access is denied by default; the docs say enforcement depends on the provider.
- Targets: Node and LangSmith are defaults; Hono and Vercel are opt-in.
- Agent Protocol: B4 targets OpenAPI 0.1.6 (`docs/dev-server/agent-protocol`).
- Hosting: the README says B4 is not a hosted platform. Do not say "no paid
  tier" unless the owner confirms it.

Verified on 2026-12-29 (see `docs/marketing/framework-positioning.md`, which is
binding and supersedes the table above where they differ):

- **Guarded:** only the built-in file and shell tools run in the sandbox;
  authored tools run in the app process. Egress is open by default.
- **Durable:** a run waiting on a tool approval survives a server restart and
  resumes when answered (proved with real runs on SQLite; Postgres not run). A
  run that is mid model call or mid tool when the process is killed is marked
  lost, not replayed. The film shows the restart only while the approval waits.
- **Open protocols:** both are served by `b4 dev`, `b4 start` and the Node
  target. Generated Hono and Vercel builds serve AG-UI but not durable Agent
  Protocol operations; a LangSmith deployment has no B4 server. Do not say
  "every agent, everywhere".
- **Visible:** typed steps are on by default. Structured replies are requested
  by the client, must be allowed for the route in config, and work on OpenAI and
  Anthropic. Tracing is LangSmith and needs a key.
- **Tested:** tests and evals replay saved or scripted model replies instead of
  calling a model; tools really run; a live run is a local opt-in. Do not say
  "recorded runs".
- **Shipped:** Node and LangSmith are default targets; Hono and Vercel are
  opt-in.
- Never say "no telemetry": the CLI reports anonymous usage with an opt-out.
- The FAQ says B4 is pre-1.0 with a changing API; the production answer says so.
- Quick start step 3 is `npm run dev`, as Getting Started has it.

### 4. Quick start: "Running in five minutes."

Three steps with real code taken from `content/docs/getting-started.mdx`:
create the app, add a tool, run `b4 dev`. Then three exits: "Open the
quickstart" (lime, the only lime in this view), "Copy a prompt for your coding
agent" (the existing `scaffold` prompt), and "Bring your LangGraph graph" to
`/docs/migrating-from-langgraph`.

### 5. Architecture: "Where it sits."

Four boxes in a row: your clients; Agent Protocol and AG-UI; B4 (routes, tools,
approvals, sandbox, memory, storage); LangGraph.js and the model. Static, no
film.

### 6. Ownership, questions, articles, closing

- **Ownership:** "Read all of it." MIT, not a hosted platform, the agent is
  code in your repository. Links to GitHub and npm.
- **Questions:** four, each answered in three sentences. Two link to existing
  `docs/faq` entries (LangGraph directly; migrating gradually); "what
  production takes" links to `docs/production-topology` and "Is B4.run
  production-ready?"; the Agent Workspace answer links to `docs/app`. Topics: how B4 differs from using LangGraph directly; keeping an existing
  graph; what production takes; how it relates to Agent Workspace.
- **Articles:** three posts. Only posts whose claims are current may be linked;
  posts that describe the retired navlog weather subagent or use a retired
  model id are excluded until fixed.
- **Closing:** the install command and "Get started".

## Films

Eight films: the hero (about 12s) and one per capability (8 to 15s). All silent,
looping, no narration, no chapters.

- **Built in** `marketing/film`, using the same kit, fonts and palette. The
  project renders one film today: `src/index.tsx` registers one composition,
  `render.mjs` hardcodes its name, target folder and poster, and `src/timing.ts`
  times every beat from narration cues. The first task is to make it
  multi-film: one manifest per film (name, duration, poster frame, output
  folder under `apps/web/public/media/framework/`), a film argument to the
  render script, and timing from the manifest for silent films. The home film
  must render byte-for-byte as before.
- Each film renders a wide and a tall cut and a poster.
- **Player:** the home film's player, reduced to poster-first, play when a third
  is in view, pause off screen, a Pause/Play control, and a still under reduced
  motion. Sources load only near the viewport.
- **Budget:** each cut at most 600 kB. A visitor loads one cut per film, so at
  most 4.8 MB across the page, and none before it is near view.
- **Drawn, not recorded:** like the home film, these are drawn in Remotion.
  They are not screen recordings and the page does not call them recordings.
- **Truth:** everything typed or shown is real. Code on screen compiles against
  the published packages. Terminal output is copied from a real run. App
  windows follow the same accuracy rules as the home film.
- **Text alternative:** each film has a one-sentence description for screen
  readers and the reduced-motion still.

### Phasing

The owner chose the full page. To keep the first PR reviewable, build in two
PRs, both required for "done":

1. **Page:** all sections, real code and screenshots, logos, quick start, the
   multi-film pipeline, and the hero and "Guarded" films. Capability sections
   without a film yet show their code panel full width. This PR may go live;
   the page must read as complete without the other films.
2. **Films:** the remaining six films.

Update, 2026-12-29: all eight films ship in one PR. Each capability has one place
for its proof, with a switch: the film first, then the code and, where there is one,
the Agent Workspace capture.

## Code and screenshots

- Code panels are fixtures under `apps/web`, typechecked in the web suite
  against the workspace packages (add `@b4run/memory` and `@b4run/testing` as
  dev dependencies of `apps/web` for the memory and test fixtures), highlighted at build time with Shiki. No code
  is typed into JSX as a string.
- The example agent is the support bot from the home film (`refundOrder`), so
  the two pages tell one story.
- Agent Workspace screenshots are captured from the app at 2x, with a recorded
  source commit, stored under `apps/web/public/media/framework/`. Claude builds and runs the
  app from `~/repos/b4app` (read-only) to capture them, and reports any state it
  cannot reach; a drawn window is never passed off as a screenshot.

## Reuse and removal

The current `/framework` sections (`DeveloperHome` and the `tour`, `gates`,
`shapes`, `ship`, `checklist`, `demo`, `playground` folders) are replaced. A
piece is kept only if a new section uses it; unused components, their tests and
their GSAP dependency are deleted in the same PR. The interactive pieces worth
keeping for the blog (gate tracer, schema playground, test replay) move to a
shared folder if the follow-up needs them; otherwise they are deleted and can be
restored from git.

## SEO, analytics, performance, accessibility

- **SEO:** title "B4: the TypeScript framework for production agents"; a
  verb-first description under 160 characters; page-level
  `SoftwareSourceCode` structured data (a new helper in `app/seo/structured-data`); the lastmod manifest regenerated.
- **Analytics:** `site:cta_click` for every exit (hero, quick start exits,
  closing, each capability link, each logo). `CTA_IDS` in
  `app/lib/analytics/events.ts` is a closed list, so each gets a new id. The
  existing install-copy event uses the `framework` surface. A new film-play
  event is added and documented in `docs/growth/README.md`.
- **Performance:** route JavaScript at most 250 kB gzip (today 328 kB); no film
  bytes before scroll; no layout shift from posters or logos.
- **Accessibility:** every film has a control and a text alternative; logos
  have names; headings are in order; 44px targets on touch; visible focus.
- **No JavaScript:** every section reads in full with posters in place of
  films.

## Positioning doc

Add `docs/marketing/framework-positioning.md`: the reader, the six messages, the
verified wording constraints above, and the banned claims. The page and future
blog posts draw from it.

## Verification

Typecheck, lint, docs check, web tests, production build, the browser layout
test extended to `/framework` at 320, 375, 768 and 1440, and screenshots
reviewed at each width. Two independent reviewers: one for accuracy of every
claim against the docs and packages, one for layout and polish against
Threadplane's home page.

## Left to the builder

Section spacing and breakpoints within the identity; the film storyboards
frame by frame; which Shiki theme tokens to use; the exact FAQ answers, drawn
from `docs/faq`; whether the architecture strip is HTML or SVG.

## Follow-ups (not in this work)

- Blog: fix the stale posts, write a blog guide, and port a small figure kit.
- Wire the browser layout test into CI.

## Owner decisions (2026-12-29)

- Films carry no third-party marks; the browser chat in "Open protocols" is
  unbranded. Logos stay on the page.
- The "Durable" film shows a restart, subject to verification.
- A seventh capability, "Visible.", covers structured replies, step contracts
  and observability.
- Claude captures the Agent Workspace screenshots from the app repo.

## Open questions for the owner

1. May the page say "no paid tier"? Until answered it says only "not a hosted
   platform".
2. Final wording of the headline and subtitle.
3. If the page exceeds 9,000px at 375px wide, screenshots collapse behind a
   tab first; if it still exceeds, the limit is raised with the owner.
