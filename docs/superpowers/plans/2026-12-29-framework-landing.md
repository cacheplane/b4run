# Framework Landing Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild `b4.run/framework` as a Threadplane-style landing page for the framework: declarative hero, logos, seven capability sections with film, code and screenshot, quick start, architecture, ownership, questions, articles.

**Architecture:** A new `apps/web/app/components/framework/` folder owns the page. Code panels are real fixture files, typechecked and highlighted at build time. Films are silent clips drawn in `marketing/film`, which first becomes multi-film. The old `components/homepage/` sections are deleted once the new page no longer imports them.

**Tech Stack:** Next 16 App Router, React 19, CSS modules and `data-ui` primitives, Shiki, Vitest, Playwright (`apps/web/e2e`), Remotion 4 in `marketing/film`.

**Spec:** `docs/superpowers/specs/2026-12-29-framework-landing-design.md`

## Global Constraints

- Identity: `docs/brand/website-design-system.md`. White page, ink text, lime `#b4ce37` as fill only, one lime button per view, sentence case, no eyebrows, no uppercase labels, no em dashes, no shadows or gradients, no dark mode, 4px grid, container 1180.
- Every claim traces to a doc page or source file. Wording constraints in the spec's capability section are binding.
- Approval code uses the long form `{ tool: "refundOrder", allowAlways: false }`.
- Models in examples: `gpt-5.4-mini` only.
- Films: silent, drawn, no third-party marks, each cut at most 600 kB, poster first.
- Phone height at 375px at most 9,000px. Route JavaScript at most 250 kB gzip.
- Repo rules in `AGENTS.md`: run from the repo root; never bare `biome check --write`; `exactOptionalPropertyTypes`; regenerate the SEO lastmod manifest after committing content.
- Subagents do not commit, push, run `pnpm build`, or start servers unless their task says so. The lead commits.
- `~/repos/b4app` and `~/repos/angular-agent-framework` are read-only.

## Review Focus

1. **A film file is missing** (PR 1 ships two of eight): the section shows its code panel full width, with no empty box and no layout shift.
2. **Reduced motion or no JavaScript:** every section reads in full; posters stand in for films; nothing autoplays.
3. **Phone at 320px:** logo rows wrap without horizontal overflow; code panels scroll inside themselves, not the page.
4. **A logo image fails to load:** the name beside it still reads; the link still works.
5. **Clipboard denied:** the copy buttons report failure and do not fire the copy analytics event.

Each has a test in the task that owns the code (Tasks 3, 4, 6).

---

## File structure

```
apps/web/app/components/framework/
  FrameworkHome.tsx        page composition (Task 6)
  framework.module.css     layout for all sections (Task 6)
  Hero.tsx  LogoBand.tsx  Capability.tsx  QuickStart.tsx
  Architecture.tsx  Ownership.tsx  Questions.tsx  Articles.tsx  Closing.tsx
  capabilities.ts          the seven sections as data (Task 6)
  logos.ts                 logo rows and hero links as data (Task 3)
  LogoMark.tsx             one mark with its name (Task 3)
  ClipFilm.tsx  clip-film.module.css  clips.ts   silent film player (Task 4)
  CodeFixture.tsx  fixtures.ts                   code panels (Task 2)
  fixtures/support-bot/**                         real, typechecked files (Task 2)
  *.test.tsx
apps/web/public/logos/<slug>.svg                  (Task 3)
apps/web/public/media/framework/<film>-{wide,tall}.{mp4,png}   (Task 1)
apps/web/public/media/framework/shot-<name>.png + shots.json   (Task 5)
marketing/film/films/<film>/film.json, src/films/<film>/**      (Task 1)
docs/marketing/framework-positioning.md                          (Task 5b)
```

## Task 1: Multi-film pipeline, hero and "Guarded" films

**Files:** `marketing/film/**`, `marketing/studio/film.mjs` only if it must find the home film at a new path, `apps/web/public/media/framework/**`.

**Interfaces — Produces:**
- `node marketing/film/render.mjs --film <name>` renders one film; with no argument it renders the home film exactly as today (same bytes for `apps/web/public/media/home/*`; prove with checksums before and after).
- Output files: `apps/web/public/media/framework/<name>-wide.mp4`, `<name>-tall.mp4`, `<name>-wide.png`, `<name>-tall.png`. Names: `hero`, `guarded` now; `files`, `durable`, `protocols`, `visible`, `tested`, `shipped` in PR 2.
- Wide 1600x1000 (16:10), tall 1000x1250 (4:5), 30 fps.

- [ ] Record checksums of the current home media; make `render.mjs`, the composition registry and timing multi-film (a manifest per film; silent films timed from the manifest, not narration cues).
- [ ] Re-render the home film; checksums match.
- [ ] Storyboard, build and render `hero` (about 12s: a `support-bot` folder appears, `b4 dev` starts in a terminal, a request arrives over Agent Protocol and the agent answers) and `guarded` (about 12s: "Refund order 1042", the run pauses on `refundOrder`, "Allow once", "Refunded $48.00 for order 1042.").
- [ ] Each cut at most 600 kB; look at proof frames of both cuts; update `marketing/film/README.md`.

## Task 2: Code fixtures and panel

**Files:** `apps/web/app/components/framework/{fixtures.ts,CodeFixture.tsx,code-fixture.test.tsx}`, `fixtures/**`, `apps/web/package.json` (dev deps `@b4run/memory`, `@b4run/testing` as `workspace:*` if the fixtures import them), `apps/web/tsconfig.json` only if fixtures need including.

**Interfaces — Produces:**
```ts
export type FixtureId =
  | "agent" | "tool" | "approval" | "memory" | "protocol" | "reply"
  | "test" | "build" | "qs-create" | "qs-tool" | "qs-run"
export function fixture(id: FixtureId): { title: string; lang: "ts" | "bash" | "http"; source: string }
// Server component. `lines` highlights 1-based lines. `wrap` off by default.
export function CodeFixture(props: { id: FixtureId; lines?: readonly number[]; label?: string }): Promise<JSX.Element>
```
- TypeScript fixtures are real files under `fixtures/support-bot/` that compile in `pnpm --dir apps/web typecheck`. `approval` is `index.ts` with the long-form approve line. `tool` is `tools/refundOrder.ts`. `memory`, `reply` (a reply schema and step contract) and `test` follow the current docs (`memory.mdx`, the 0.14/0.15 docs, `testing-agents`). `protocol` lists `POST /threads`, `POST /runs/stream`, `POST /agui/{routeId}`. `qs-*` are copied from `content/docs/getting-started.mdx`.
- Reuse the site's existing Shiki highlighter and code styling (`components/mdx`), not a new one.

- [ ] Test: every `FixtureId` resolves, has non-empty source, no em dash, no model id other than `gpt-5.4-mini`; `approval` contains `allowAlways: false`; the panel renders the title and a copy button; a denied clipboard shows failure and sends no analytics event.
- [ ] Implement; typecheck; focused vitest.

## Task 3: Logos

**Files:** `apps/web/public/logos/*.svg`, `apps/web/app/components/framework/{logos.ts,LogoMark.tsx,logos.test.tsx}`.

**Interfaces — Produces:**
```ts
export interface Logo { slug: string; name: string; href: string }
export const HERO_LINKS: readonly Logo[]   // LangGraph, Agent Protocol, AG-UI, LangSmith
export const LOGO_ROWS: readonly { label: string; note?: string; items: readonly Logo[] }[]
export function LogoMark(props: { logo: Logo; ctaId: string }): JSX.Element  // a link: 20px mark + name
```
- Rows and members exactly as the spec's "Logos" section (eight model providers with the optional-peer note; clients; storage; runs on). Every `href` is an existing doc route.
- Marks: official simple marks as single-colour SVG (`currentColor`) where the owner's guidelines allow; otherwise the official mark unmodified. No downloads from untrusted sources: take marks from the vendors' own brand pages or from Threadplane's `apps/website/public/logos` where present (read-only copy). Where no mark can be sourced cleanly (for example Agent Protocol), use a neutral glyph and say so in the report. Record each mark's source in `apps/web/public/logos/SOURCES.md`.

- [ ] Test: every logo has an SVG on disk, a name, and an `href` that resolves to a real docs route; no duplicate slugs; a mark that fails to load leaves the name visible (the name is text, not `alt`).
- [ ] Implement.

## Task 4: Silent film player

**Files:** `apps/web/app/components/framework/{ClipFilm.tsx,clip-film.module.css,clips.ts,clip-film.test.tsx}`. May import from `components/home/playback.tsx`; must not change the home film's behaviour.

**Interfaces — Produces:**
```ts
export type ClipName = "hero" | "files" | "guarded" | "durable" | "protocols" | "visible" | "tested" | "shipped"
export function clipAvailable(name: ClipName): boolean   // server: all four files exist
export function ClipFilm(props: { name: ClipName; alt: string }): JSX.Element
```
- Poster first with reserved aspect ratio (16:10 at 768px and up, 4:5 below); `preload="none"`; source set when within 800px of the viewport; plays muted and looping when a third is in view; pauses off screen and when the tab is hidden; a Pause/Play button (44px on touch); reduced motion or no JavaScript shows the poster only; `alt` is the text alternative; a new `site:film_play` analytics event fires once per film per visit (add it to `app/lib/analytics/events.ts` and `docs/growth/README.md`).

- [ ] Tests for each behaviour above, including `clipAvailable` false.
- [ ] Implement; focused vitest.

## Task 5: Agent Workspace screenshots

**Files:** `apps/web/public/media/framework/shot-*.png`, `shots.json`.

- [ ] Build and run the app from `~/repos/b4app` (read-only; build output in the scratchpad). Capture at 2x: the approval card on a tool call (`shot-approval.png`), a thread in progress (`shot-thread.png`), a thread showing steps or a structured result (`shot-steps.png`). Record the app commit and how each state was reached in `shots.json`.
- [ ] If a state cannot be reached, stop and report exactly what blocks it. Do not draw a substitute.

## Task 5b: Positioning doc and the restart claim

**Files:** `docs/marketing/framework-positioning.md`.

- [ ] Write the reader, the six messages, the verified wording constraints and banned claims from the spec.
- [ ] Verify in `packages/core`, `packages/sqlite-storage`, `packages/postgres-storage`, `packages/permissions` and their tests whether a run waiting on an approval survives a process restart and resumes. Report file references and a verdict; record it in the doc.

## Task 6: Assemble the page

**Depends on Tasks 2 to 5.** **Files:** the rest of `components/framework/**`, `apps/web/app/framework/{page.tsx,opengraph-image.tsx}`, `app/seo/**` (title, description, a `SoftwareSourceCode` helper), `app/lib/analytics/events.ts` (new `CTA_IDS`), `components/Header*` (quiet Download on `/framework`), `apps/web/e2e/layout.spec.ts`, deletion of `components/homepage/**` pieces the page no longer uses and the `gsap` dependency.

- [ ] Tests first: section order and headings; one lime button per view; hero has the headline, subtitle, command, four hero links, version from `packages/sdk/package.json`; seven capability sections each with title, copy, code, links; a section whose film is unavailable renders code full width; quick start has three steps and three exits; four questions; articles exclude posts that mention the retired weather subagent or a retired model id; structured data present; header Download is not a primary button on `/framework`.
- [ ] Implement sections and CSS at 320, 375, 768, 1024, 1440.
- [ ] Extend the browser layout test for `/framework`: no horizontal overflow, tap targets, zero layout shift, height at 375 at most 9,000px.
- [ ] Remove the old sections; typecheck, lint, focused vitest.

## Task 7: Review and polish

- [ ] Reviewer A (accuracy): every sentence, code line and logo against docs and packages.
- [ ] Reviewer B (layout): screenshots at five widths against Threadplane's home page and the design system; measures spacing.
- [ ] Fix findings; repeat until both pass.

## Task 8: Verification (lead)

- [ ] Commit; `pnpm --dir apps/web seo:lastmod`; commit.
- [ ] `pnpm test:release-integrity`, `pnpm lint`, `pnpm build`, `pnpm typecheck`, `node scripts/check-docs.mjs`, web tests, brand-migration test, `test:browser`, `seo:lastmod:check`.
- [ ] Serve on :3200 for the owner. No push until the owner has reviewed.
