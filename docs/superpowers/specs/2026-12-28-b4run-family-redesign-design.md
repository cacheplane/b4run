# b4.run family redesign: master plan

Date: 2026-12-28. Branch: `blove/b4run-brand-redesign-dbc2d9`. One PR, reviewed by Brian before push.

## Intent

b4.run joins the family of sites Brian builds under LiveLoveApp (LLA) and cacheplane: liveloveapp.com, threadplane.ai, hashbrown. They share one geometry and type system and each keeps its own mark and accent. b4.run currently stands apart ("Paper Relay v1": warm paper, Inter, square corners, uppercase mono eyebrows).

The site also changes what it leads with. The new tagline is **"Dropbox for agents"** and the home page leads with **Agent Workspace**, the Mac and iPhone app. The TypeScript framework stays a first-class product with its own landing page.

## Decisions made by Brian (2026-12-28)

1. **Hero claims:** app-led, and Project sync (choose a folder, snapshots, history, restore, private previews) is presented as the headline feature. Project sync merged to b4app main on 2026-12-28 and is not in Agent Workspace 0.1.5, so **this site must ship with or after the app release that contains it**.
2. **Accent:** lime `#b4ce37`. Olive is dropped as a text accent.
3. **App name on the site:** Agent Workspace.

## Calls made in this plan (Claude's, open to correction)

- **Rules:** follow LLA's written design rules, not Threadplane's looser recent practice. No eyebrows, no uppercase or letter-spaced labels, no gradients, shadows or glass, no stat tiles, no rows of identical icon-topped cards, no dark CTA card, no em dashes in site copy. Dark code panels are allowed, as on every family site.
- **Geometry:** Threadplane and hashbrown's version of the system (1180 container, 4px grid), because b4.run needs docs and API layouts and that version has them.
- **Lime cannot be text on white** (1.8:1). Links are ink with an underline; lime is a fill: the primary download button (ink text on lime, 10.9:1), the emphasis surface tint, the "working" mark, and the accent on dark code panels. Focus rings are ink.
- **No dark mode.** No family site has one and the current site has none.
- **Docs shell:** ordinary page scroll with sticky sidebar and TOC. Threadplane's locked-scroll shell exists for its Run and Code modes, which b4.run does not have.
- **README, demo video and repository social card keep the framework headline** ("Ridiculous speed. Readable code."). They describe the framework repo. The website home changes; `/framework` keeps that headline.
- **Docs content is restyled, not rewritten**, except where it would contradict the new home page: `/docs/app/install`, `/docs/app/accounts-and-data` and `/docs/app/b4-agents` (Project sync), the `/docs/app` pages that spoke of the iPhone app as available, and the header/footer links.
- **"Dropbox" is another company's trademark.** Used as a comparative tagline here by Brian's decision; flagged for his legal judgement, not resolved in this PR.

## Goals

- One identity across home, landing pages, docs, API reference, blog and utility pages.
- Fidelity on par with threadplane.ai: aligned edges, one spacing grid, consistent heading ranks.
- A faithful, accessible HTML/CSS rendering of the Agent Workspace window in the hero.
- Updated brand and style guides that describe what is actually built.
- All repo gates green (`pnpm ci:validate`), with tests rewritten deliberately where they pin the old identity.

## Non-goals

- Dark mode. New docs content. Changing docs URLs or `nav.ts` location (the CLI bundles it).
- Changes to packages outside `apps/web`, except brand docs under `docs/brand` and anything a gate requires.
- Regenerating the demo video or README.

## Anti-goals

- Claims the product does not support: runs in the cloud, works with the laptop closed, team sharing, end-to-end encryption, App Store or TestFlight links, "open source" for the app, "everything stays on your Mac".
- Retyped code samples. Home and framework code comes from tested fixtures.
- Apple SF Symbols artwork on the web. Use drawn equivalents.

## Identity: "B4 Family v2"

### Colour tokens (`apps/web/app/styles/tokens.css`, mirrored in `lib/design-tokens.ts`)

| Role | Value | Notes |
|---|---|---|
| page | `#ffffff` | |
| surface | `#f7f7f8` | cards, panels, docs sidebar |
| surface-raised | `#ececee` | chips, pressed, inline code |
| rule | `#e8e8e8` | hairlines |
| rule-strong | `#8a8a8e` | input and control borders (3:1) |
| ink | `#0d0d0d` | text, default buttons, logo |
| ink-muted | `#5d5d5d` | secondary text |
| relay (lime) | `#b4ce37` | fill only |
| relay-tint | `#eef4d0` | the one emphasis surface: active nav, selected, callout tip |
| relay-ink | `#2f3a0c` | text on tint |
| focus | `#0d0d0d` | 2px ring, 2px offset |
| panel / panel-strip | `#0d0d0d` / `#161617` | code |
| panel-ink / muted / dim | `#ececec` / `#b8b8bc` / `#9c9c9c` | |
| panel-rule / panel-accent | `#262628` / `#b4ce37` | |
| ok, warn, danger (+ tints) | keep current hues, danger `#962e1f` | status only |

Existing token names are kept where the role survives, so most CSS keeps working. `--color-olive` is removed. Exact values may move slightly to pass the contrast pairs in the rewritten `design-system.test.ts`; the roles may not.

### Type

Hanken Grotesk for everything (400, 500, 600), JetBrains Mono for code, both through `next/font`. Inter is removed.

| Rank | Size / line height | Tracking | Weight |
|---|---|---|---|
| display (h1 of `/`, `/framework` and `/app/download`) | clamp(42px, 5vw, 64px) / 1.04 | -0.035em | 600 |
| section h2 (marketing) | clamp(34px, 4vw, 48px) / 1.08 | -0.035em | 600 |
| h1 (docs, blog, API) | 44px / 1.08 (36 phone) | -0.035em | 600 |
| h2 | 30px / 1.2 (26 phone) | -0.025em | 600 |
| h3 | 22px / 1.3 (20 phone) | -0.02em | 600 |
| lede | 19px / 1.55 | | 400, muted |
| body (marketing) | 17px / 1.6 | | 400 |
| body (docs) | 16px / 1.75 | | 400 |
| small | 14px / 1.5 | | |
| code | 13px / 1.65 | | |

Every rank is a token. Page CSS references tokens and never restates sizes.

### Geometry

- 4px spacing grid, tokens `--space-1` (4) through `--space-24` (96).
- Container 1180px **including** gutters; gutter 16 / 24 (>=768) / 32 (>=1024). Header, every section and the footer use the same two tokens.
- Header 64px. Section gap 64 / 96 (>=1024), applied once per section.
- Radii: 8 control inner, 12 menu, 16 screenshot and code, 20 docs card, 28 large panel, pill for buttons and chips. Radius shrinks inward.
- No shadows, no gradients. Depth comes from the surface tint and hairlines.
- Breakpoints 768, 1024, 1280 (TOC). Controls 32 / 36 / 44; 44px touch targets below 1024.

### Components

Pill buttons (primary ink, accent lime, secondary hairline, ghost); underlined ink links; "Learn more ›" text links; large borderless surface panel with flush demo frame; capability card (copy beside visual, alternating); hairline rows; dark code panel (one implementation shared by home and docs); callouts as tinted 20px cards without left accent bars; chips; kbd; search dialog.

### Logo

Existing b4 wordmark and compact mark, unchanged, in ink. Footer adds "Built by LiveLoveApp" attribution, per LLA's open item.

## Site map after the change

| Route | Change |
|---|---|
| `/` | New app-led home, "Dropbox for agents" |
| `/framework` | New. The current home sections (folder tour, guardrails, route shapes, test and ship, checklist, demo), restyled, under "Ridiculous speed. Readable code." |
| `/app/download` | Restyled as the download landing page; primary CTA target. Stays `noindex` until Brian lifts it (terms and privacy pages are still placeholders) |
| `/docs`, `/docs/**` | New shell and prose styling; content unchanged except the `/docs/app` pages listed above |
| `/docs/api`, `/docs/api/*` | Same shell; reference styling (mono titles, import line, hairline rows for export tables) |
| `/blog`, `/blog/*`, `/updates`, `/privacy`, `/pair`, `/app/*`, 404 | Restyled through tokens and primitives |
| OG images, manifest, favicons theme colour | Updated to the new palette |
| `/brand/identity` | Updated guide and kit version |

Header: logo, Agent Workspace, Framework, Docs, Blog, search, GitHub, "Download" pill. Footer: Product, Resources, Legal columns on the shared container, attribution row.

## Home page

1. **Hero.** h1 "Dropbox for agents." One sentence: your agents live in a folder; Agent Workspace keeps the folder, its history and every conversation in sync on your Mac and your phone. CTAs: "Download for Mac" (lime pill), "Read the docs ›". Requirement line: Apple silicon, macOS 26 or later. No eyebrow.
2. **App window.** Full-container HTML/CSS rendering of the Mac window (sidebar with Need you / Working / Finished, approval card with Allow once, and a thread with a running plan). It shows no sync status: the real window has none, and Project sync is drawn in the capability visuals instead. Built from `b4app/docs/screenshots/mac-window-light.png` and the tokens in the b4app research report. Traffic lights added. `role="img"` with a full text alternative; decorative internals hidden from assistive tech.
3. **Capabilities**, alternating copy and visual in surface cards:
   - Synced. A folder that syncs (choose folder, numbered snapshots).
   - Versioned. History and restore a copy.
   - Previewed. If the hub's operator allows it, approved edits become private previews.
   - Attended. See which agents need you; approve without opening the thread.
   - Everywhere. Mac today, iPhone marked "coming soon" (until
     2026-12-29, when the owner chose to write it as on the App Store).
4. **Bring your agents.** Codex, Claude Code, your own B4 agents; they run on your Mac with the logins you already have.
5. **Build your own.** Framework panel: "An agent is a folder." Folder tree and a real fixture snippet; names TypeScript, tools, planning, memory, skills, subagents, evals (an SEO test requires them visible on `/`); `npm create b4-app@latest` copy command; link to `/framework`.
6. **How it works.** Three steps: your Mac runs the agents; the hub stores and relays; your phone shows and answers.
7. **Questions.** Where agents run, what leaves the Mac, what an account is for, what it costs (only if sourced), limits.
8. **Recent articles**, then the footer.

Copy rules: first person where Brian speaks, short sentences, no em dashes, every claim traceable to the b4app research report (`scratchpad/research/b4app.md`) or the b4app repo.

## Approaches considered

- **A. Retoken in place.** Swap token values and fonts, leave structure. Cheapest, but the home page hard-codes type and spacing per module and there are two code panels, so the result would not align and would not meet the fidelity goal.
- **B. Foundation first, then page builds in parallel (chosen).** One pass rewrites tokens, type and spacing scales, primitives, chrome and the design-system test. Then independent builders take disjoint file sets (home, framework, docs, API and utility pages, brand guides), then shared polish and review. Matches how Threadplane got its alignment: everything consumes the same tokens.
- **C. New app beside the old one.** Clean slate, but it would fork the docs pipeline that the CLI bundles and the SEO registry that tests pin. Rejected.

## Build plan

All work happens in this worktree. Builders do not run git; the lead commits between phases. Run commands from the repo root. Never run bare `biome check --write`.

**Phase 1: foundation (one builder).** `styles/tokens.css`, `lib/design-tokens.ts`, `styles/base.css`, `styles/ui.css`, `styles/prose.css`, fonts in `app/layout.tsx` and `app/docs/layout.tsx`, Shiki theme and generated `syntax.css`, `components/ui/*`, header, footer, mobile menu, `ReadingLayout`, shared code panel, 404. Rewrite `design-system.test.ts` to pin the new identity (allow white, radius tokens; keep banning undeclared colours, shadows, gradients). Update `site-chrome`, `primitives`, `header`, `footer`, `mobile-menu`, `links`, syntax snapshot tests.

**Phase 2: pages (parallel builders, disjoint files).**

| Builder | Owns |
|---|---|
| Home | `app/page.tsx`, new `app/components/home/**` (including the app window), home SEO entry, root OG image |
| Framework | `app/framework/**`, existing `app/components/homepage/**` restyled, its SEO entry, the lastmod source mapping |
| Docs | `app/docs/layout.tsx`, `app/docs/page.tsx`, `components/docs/**` (not `nav.ts` structure), `components/mdx/**`, `mdx-components.tsx`, docs OG image, `/docs/app/install` copy |
| API and utility | `content/docs/api*` presentation, API reference components and styles, blog, updates, privacy, pair, `app/app/**` |
| Brand | `docs/brand/guidelines.md`, `docs/brand/website-design-system.md`, `public/brand/identity/**`, `assets.json`, manifest, kit zip |

**Phase 3: polish loops.** Playwright screenshots of every route type at 320, 375, 768, 1024, 1440, 1920. A measurement script (kept under `apps/web/e2e` or scratchpad, decided by what the repo's CI can run) asserts: spacing on 4px, no horizontal overflow, header/section/footer edges within 1px, same-rank headings identical, 44px touch targets on phones. Fix, re-shoot, repeat at least three rounds or until a round finds nothing.

**Phase 4: responsive audit** of every route at phone and tablet widths, including the mobile menu, docs sidebar and TOC, code overflow, tables, the app window.

**Phase 5: independent review.** Separate reviewers who did not build: visual fidelity against Threadplane and the LLA rules; claim accuracy against b4app; accessibility; code review of the diff. Fix what they confirm.

**Phase 6: gates.** `pnpm build`, then `pnpm ci:validate`; commit content, then `pnpm --dir apps/web seo:lastmod` and commit. Check whether a changeset is required (`@b4run/web` is not published; confirm with `scripts/check-changesets.mjs`). No push; hand to Brian.

## Known gates that must be rewritten or satisfied

See `scratchpad/research/b4run-web.md` section 9. In short: design-system test, site-chrome font mock, homepage and header tests, SEO title and OG alt pins, `signal-attributes` CTA ids declared in `events.ts`, `nav.test.ts`, `check-docs.mjs` header and mobile-menu link checks, llms.txt pins, brand-reference-url test, OG render tests, the former-name scan (never use the retired product name or domain, even as a colour name), SEO lastmod.

## Before launch (Brian)

- Ship the Agent Workspace release that contains Project sync first.
- Write `/app/terms` and `/app/privacy`, then lift `noindex` on `/app/download`.
- Decide on the "Dropbox" trademark question.
- Threadplane's pricing page describes b4.run as "The agent side. A TypeScript framework on LangGraph.js"; update it to match if wanted.

## Home film

**Intent.** One continuous take that shows what saving a file leads to. It shares one section with the capability cards: the heading "Save the folder. Follow the work.", one lede, the film, then "Synced" and the rest. The film has no heading of its own. A voice explains each beat. Sound is off until asked for, and subtitles are on. Source: `marketing/film`. Player: `apps/web/app/components/home/HomeFilm.tsx`.

| Beat | Seconds | Shows | Script (cue times) |
|---|---|---|---|
| Finder | 0 to 7.3 | A folder of agents, every item with a synced check on its icon and "Up to date" along the foot; `support-bot` opens to `src/app/hello/index.ts`. | "Hi, I’m Brian." (0.4) "Every agent I build with B4 is just a folder on my Mac." (1.9) |
| Editor | 7.3 to 11.1 | The agent file as it is. | "Let’s say our support bot needs to issue refunds." (7.3) |
| New tool | 11.1 to 16.3 | `tools/refundOrder.ts` appears in the tree on "add a tool" and is typed: an import, the description, a typed `orderId`, and `billing.refund`. | "So I’ll add a tool: one file that calls our billing API." (11.1) |
| Approval | 16.3 to 23.2 | On "one line", one line in `index.ts`: `tools: { approve: [{ tool: "refundOrder", allowAlways: false }] },`. | "Now, refunds are real money," (16.3) "so I’ll add one line to require approval on every call." (18.5) |
| Sync | 23.2 to 33.1 | Option-Command-S on "save" saves both files. On "that’s it" the editor goes back into its row and the camera pulls out to the `support-bot` folder, now with `tools/refundOrder.ts`. Both files and the folders above them (`tools`, `hello`, `app`, `src`) carry a turning sync badge, and the foot reads "Syncing 2 items…". After "watches the folder" each settles to a check, files first and then up the tree, until the foot reads "Up to date" (27.1). On "my changes go" the two files' checks grow into 12, which takes the camera to the hub. The Mac's label turns to "Saved". | "I save, and that’s it. Project sync watches the folder," (23.2) "so my changes go to my hub on their own, as a new snapshot." (27.3) |
| Preview | 33.1 to 39.5 | A copy of 12 arrives beside the server for 11, which is marked as serving. 12 goes queued, then building. | "From there, once the operator approves it," (33.1) "that snapshot builds as a private LangSmith preview." (36.1) |
| Replacement | 39.5 to 46.9 | 12 is complete and verifying while 11 serves. On "verified" the one lime tick moves from 11 to 12, 12 is ready, and only then is 11 removed. | "And the deploy is atomic:" (39.5) "the new one only replaces the old once it’s verified." (41.7) |
| App | 46.9 to 59.5 | Project sync reads "Last preview · ready". In a thread, "Refund order 1042" stops at the tool's approval on "stops and asks"; the pointer presses Allow once on "once"; the agent replies. The window returns to Finder by 60.3. | "Back on my Mac, I’ll ask the bot for a refund." (46.9) "And before it touches anything, it stops and asks me." (51.5) "I’ll allow it once, and we’re done." (56.0) |

**Pace.** Brian reads at 158 words a minute, which is `wpm` in `marketing/film/film.json`. `node marketing/studio/retime.mjs` times every cue from its word count, with a breath after each sentence and a longer one between scenes, then sets the shots, the length and the poster. `src/timing.ts` hangs each beat on the words it shows. Changing the pace is `retime --wpm N`, then a render. Long sentences are split over two captions at a breath, so none is over two lines at 375.

**Accuracy.** Checked against b4app `main` on 2026-12-29.

- The app shows an automatic preview only as text, in Project sync and Snapshot history. It cannot open the preview or run a thread against it. The film's reply comes from the project folder on the Mac, so that line starts "Back on my Mac".
- Previews need the hub operator's grant and approval on the Mac. The script carries the condition ("once the operator approves it"), and so does the "Previewed" card. The lede does not mention previews.
- **"Atomic" means one thing here:** a private preview replaces the one before it whole, and only once it is verified. Do not use it for more. In b4app's `Preview`: each attempt creates its own server (`control.mjs` `candidate`, `langsmith.mjs` `create`); `ready` is saved only after `provider.verify` (`control.mjs` 163 to 166); `retireOlder` refuses to run without a verified successor (`control.mjs` 85 to 102); and a candidate that fails leaves the ready one alone (`test/flow.test.mjs`, "Failed candidate preserves the last ready deployment"). The README says the same under "Request a preview and recover".
- The limits of that claim. The old server is removed after the new one is ready, so for a moment both serve. No address moves from one to the other: each has its own. It holds under one grant with `maxActiveServers` at 2, the default; at 1 the old server has to be removed first. A server under a different grant ID is not removed by its successor, so the film's 11 goes only if the operator updates the grant for the new tool and keeps its ID. Any server is also removed at its lease or grant deadline. Live publishing is manual and is not part of the claim.
- "Watches the folder" is literal: `ProjectWatcher` looks about every two seconds and sends a snapshot once two looks in a row match. The owner approves this once, when sync starts. It leaves out `.env` files, dependencies and the runtime workspace, so the script says "my changes" and not "every change". A new file under `src/app/` does not stop it; a change to configuration, dependencies or `src/lib` does when previews are on, until sync is approved again.
- **The app does not put sync badges in the Finder today, and has no Finder extension.** The film shows them, and the words along the foot of the window, at the owner's direction. They are not evidence of a feature: do not describe Finder badges in the site's copy or docs until the app has them. The badges are B4's own, a lime disc with an ink check and an ink disc with two turning lime arrows, and copy no other sync client's artwork.
- The film's checks settle just before the snapshot leaves for the hub. In the app a project reads "Saved" only after the hub has the snapshot, which is when the film's "Your Mac" label says it. "Saved" and "Generation 12" are the app's words (`ProjectSyncSummary`). "Serving", "verifying" and "removed" are the film's; the app would show the preview's stored state.
- A preview grant today lets only listed agent `index.ts` files differ from the build its operator reviewed, and a snapshot with a new file does not match (`verifySource` in b4app's `Preview/seal.mjs`). A new tool therefore builds only after the operator reviews and pins a build that has it. The script says "once the operator approves it" for that reason, and the film does not show that step.
- The approval is what the app shows for a B4 tool: a card over the field, in its own words, with the title `tool`, then `toolName`, `argsPreview` and `suggestedPattern` as they came, then Allow once and Deny (`AgentProtocolRecovery`, `WorkCard` and `CardRequest`). It differs from the "Wants to run a command" card elsewhere on the page, which is a Codex or Claude command. The sidebar is closed; open, it would hold a second card with Review and Deny.
- The long form of `approve` is used because the short one lets a person answer Always, and then not every call asks. The code on screen typechecks beside a small `src/lib/billing.ts`, and `b4 check` accepts it.
- Command-S saves one file in most editors, so the film shows Save All.

**Behaviour.**

- It plays, silent, while a third of it shows in a visible tab, and loops.
- Subtitles sit in a band under the picture, inside the frame. The band is as tall as the longest line at every width, so nothing moves. The page draws them from the cues in its HTML. Hiding them is remembered for the visit. The video also has a captions track, which is not fetched until a player turns it on.
- Six chapters sit under the frame, each a bar that fills as it plays, over its name: Folder, New tool, Approval, Sync, Deploy, In the app. They are one row, and two rows of three on phones, so none is hidden behind a scroll. Pressing one goes to its start with its subtitle; a paused film shows that frame and stays paused. It works before the film has loaded. `chapters` in `marketing/film/film.json` names the shot each opens with, and the site takes the times from `shots`, so a new pace moves them. A chapter whose shot is gone stops the build.
- Sound is a second pair of MP4s with the voice in them. Its controls are there only when the site was built with both files: a pill on the picture, "Sound off · Turn on", and the speaker button under the frame, always in step. Either starts the current chapter again with sound. It speaks to the end of the film and returns to the silent loop. Off screen or in a hidden tab it pauses, and goes on with sound when it is back. The choice is not stored, so a page never opens speaking.
- The pill is at the bottom left of the wide cut. The tall cut fills its frame and puts Allow once and the message field in that corner, so on phones the pill has a strip of its own between the picture and the subtitles.
- Under reduced motion, without JavaScript, or when it cannot load, the poster stands above the script as a list. Under reduced motion a narrated film also offers "Play with sound", which plays it once. The same list is what a screen reader reads otherwise.

**Recording.** `marketing/README.md`: serve the studio, rehearse at your pace, record, mix with the take's film start, export, publish. The studio's pace field moves the script within each line and marks how each line fits; a take is always at full speed. The voice has no music under it. `marketing/film/narration.vtt` is the one source of the words and times.

**Rendering again.** `marketing/film/README.md`. Two cuts, 1920 x 1080 and 1080 x 1350, 60 frames a second, with posters. The tall cut goes to phones held upright.

**Builder's call.** The pacing, the lede, the chapter names, the first person and transitions, taken from Brian's Threadplane film, and the poster frame (the approval).
