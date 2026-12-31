# Blog Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the new b4.run blog post layout, post ending, cover art, figure system and blog guide, with the 0.15 post rebuilt on them as the reference post.

**Architecture:** Everything lives in `apps/web` and is written in its own system: CSS modules, the tokens in `app/styles/tokens.css`, the `data-ui` primitives. Post data grows a few frontmatter fields in `post-index.ts`; the post page composes a header, a left contents rail, the article and an ending. Figures are components under `app/components/blog/figures/`, client ones loaded per post through `next/dynamic`, each reading only from its post's `scenario.ts`, which a test checks against a recording.

**Tech Stack:** Next.js 16 (read `apps/web/AGENTS.md` first: this Next has breaking changes), React 19, `@next/mdx`, CSS modules, Vitest, Playwright, Biome.

**Spec:** `docs/superpowers/specs/2026-12-31-blog-layout-and-figures-design.md`. Read it with this plan. The mockups are in `.superpowers/brainstorm/1958-1798740827/content/` (`post-layout.html` option B, `figures-and-ending.html` option A "light", `blog-index.html`).

**Scope:** the foundation PR only. The three rewrite batches (releases, concepts, builds) each get their own plan after their briefs are agreed with Brian.

## Global Constraints

- Run every command from the repo root.
- Never run bare `biome check --write`; use `pnpm lint` or scope Biome to changed files.
- `exactOptionalPropertyTypes: true`: use conditional spreads, never `{ x: undefined }`.
- In `apps/web`, follow the import style of the file's neighbours.
- Slugs, titles and dates of posts do not change. No `updated` date is added.
- No word limit on posts.
- Widths: running text 600px, code/tables/images/video 720px, figure `text` 600px, `wide` 860px, `full` the article column. Contents rail about 200px, shown from 1024px.
- Figures are light: frame on `--color-surface`, inner panes on `--color-page`, selected or surprising state on `--color-relay-tint` with `--color-relay-ink`. No dark figure.
- Spacing uses the `--space-*` tokens only. `:hover` only inside `@media (hover: hover)`.
- The site is light-only; no dark variants.
- Examples and posts use gpt-5-family models only.
- No changeset (`@b4run/web` is private).
- Prose and captions are drafts for Brian. Nothing merges without his yes.
- Local tests: `pnpm --dir apps/web test -- <path>` for focused runs; use `--maxWorkers=2` if the machine is shared.

## Review Focus

1. A post with no H2: no rail, no mobile contents, and the article still sits in the same column. (Task 3)
2. A post without `next`: the author card takes the full row; no empty card. (Task 4)
3. A `cover` or `kind` value that isn't in the list: the build fails naming the file, not a blank cover. (Task 1)
4. Two figures with the same number, or a blank caption: the build fails. (Task 5)
5. JavaScript off: every figure shows its opening state and the page reads in order. (Tasks 5, 9)

---

### Task 1: Post data

**Files:**
- Modify: `apps/web/app/components/blog/post-index.ts`, `apps/web/app/components/blog/post-format.ts`
- Create: `apps/web/app/components/blog/post-covers.ts`
- Test: `apps/web/app/components/blog/post-index.test.ts`, `apps/web/app/components/blog/post-covers.test.ts`

**Interfaces (Produces):**

```ts
// post-covers.ts
export const COVERS = ["records", "stack", "flow", "grid", "orbit", "split"] as const
export type Cover = (typeof COVERS)[number]
/** Frontmatter cover, else a stable pick from the slug. */
export function coverFor(post: Pick<Post, "slug" | "cover">): Cover

// post-index.ts
export type PostKind = "release" | "explainer" | "tutorial"
export interface Author { name; avatar; url; role: string; bio: string;
  links: readonly { readonly label: string; readonly href: string }[] }
// Post gains:
readonly kind: PostKind                       // frontmatter kind; default release for type "release", else "explainer"
readonly cover?: Cover
readonly next?: { readonly label: string; readonly href: string }
readonly leadFigure?: string
```

`postKind(post)` in `post-format.ts` returns `"Release 0.15.0"`, `"Explainer"` or `"Tutorial"` ("Essay" is retired). `AUTHORS.brian` gains `role: "Founder, B4.run"`, a one-line `bio` (draft for Brian) and links GitHub `https://github.com/blove`, LinkedIn `https://www.linkedin.com/in/blove`, X `https://x.com/blovedev`.

- [ ] **Step 1: Failing tests.** In `post-index.test.ts`: a post with `kind: tutorial` parses to `kind === "tutorial"`; a release with no `kind` is `"release"`; a plain post is `"explainer"`; `kind: essay` throws with the filename; `cover: nope` throws with the filename; `next: { label: "x" }` (no href) throws; a valid `next` and `leadFigure` round-trip. In `post-covers.test.ts`: `coverFor` returns the frontmatter cover when set; returns the same cover for the same slug on repeated calls; every one of the 15 real slugs maps into `COVERS`; the 15 real posts use at least four different covers.
- [ ] **Step 2:** Run `pnpm --dir apps/web test -- app/components/blog/post-index.test.ts app/components/blog/post-covers.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. `coverFor` hashes the slug (sum of char codes, or FNV) modulo `COVERS.length`; if the real posts land on fewer than four covers, change the hash, not the test.
- [ ] **Step 4:** Run the same command. Expected: PASS. Fix other tests that asserted "Essay".
- [ ] **Step 5:** Commit: `feat(web): post kind, cover, next step and lead figure frontmatter`.

### Task 2: Cover art, cards and the index

**Files:**
- Create: `apps/web/app/components/blog/PostCover.tsx`, `apps/web/app/components/blog/post-cover.test.tsx`
- Modify: `apps/web/app/components/blog/PostCard.tsx`, `FeaturedPostCard.tsx`, `blog.module.css`, `post-cards.test.ts`

**Interfaces:** Consumes `coverFor`, `postKind`. Produces `PostCover({ post, className? })`: a server component rendering an inline `<svg aria-hidden="true">` for the post's motif, drawn only with `--color-ink`, `--color-panel`, `--color-surface`, `--color-relay`, `--color-relay-tint`. Six motifs, each visibly different at 320×120.

- [ ] **Step 1: Failing tests.** `PostCover` renders an `svg[aria-hidden="true"]` with `data-cover` equal to `coverFor(post)` for each of the six covers, and no `<title>`. `PostCard` output contains the cover, the kind label before the title, the title, description and the meta line. `FeaturedPostCard` contains a cover.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement to match `blog-index.html`: card = cover on top (120px tall), then a small uppercase mono kind label, title, description, meta foot. Featured = text left, cover right from 1024px; cover above below that.
- [ ] **Step 4:** Tests PASS. `app/blog/page.tsx` and the tag page need no change beyond what the cards bring.
- [ ] **Step 5:** Commit: `feat(web): generated cover art on blog cards`.

### Task 3: Post page layout and header

**Files:**
- Create: `apps/web/app/components/blog/PostContents.tsx` (client), `apps/web/app/components/blog/post-layout.test.tsx`
- Modify: `apps/web/app/blog/[slug]/page.tsx`, `apps/web/app/components/blog/PostHeader.tsx`, `blog.module.css`, `apps/web/app/styles/design-system.test.ts`, `apps/web/app/styles/tokens.css` (width tokens)

**Interfaces:**
- Produces tokens `--post-text: 600px`, `--post-media: 720px`, `--post-wide: 860px`, `--post-rail: 200px`.
- `PostContents()`: uses `useDocsHeadings()` from `../docs/use-docs-headings`, keeps `level === 2` only, renders `<nav aria-label="In this article">` with the heading "In this article" and `data-ui="nav-item"` links with `aria-current="location"`; returns `null` with no H2. `DocsTOC` and docs pages are not changed.
- Page structure: `PostHeader` (centred) → optional lead figure slot (filled in Task 5) → columns `[rail | article]` → `PostEnd` (Task 4; leave the existing pager in place until then).

- [ ] **Step 1: Failing tests.** `PostHeader` renders, in order: the "All posts" link, an eyebrow containing the kind label, the date and "N min read", the `h1`, the description, the author name and role; it renders no tag list. `PostContents` given an article with H2 and H3 headings lists only the H2s; given none it renders nothing. In `design-system.test.ts`, replace the two `.outline` rows with rows for the new rail class (`position: sticky;`, `align-self: start;`).
- [ ] **Step 2:** Run `pnpm --dir apps/web test -- app/components/blog app/styles`. Expected: FAIL.
- [ ] **Step 3:** Implement to match `post-layout.html` option B. From 1024px: grid `var(--post-rail) minmax(0, 1fr)`, rail first and sticky under the header. Below 1024px: rail hidden, `MobileDocsTOC` shown as today. No H2: single column (`data-rail="none"`). Inside the article: paragraphs, lists, headings, quotes max `--post-text`; `pre`, tables, images, video, `[data-ui="frame"]` max `--post-media`; all left-aligned. Give blog code blocks a language bar by styling the label `app/components/mdx/CodeBlock.tsx` already derives; do not change docs code blocks.
- [ ] **Step 4:** Tests PASS; `pnpm --dir apps/web typecheck` passes.
- [ ] **Step 5:** Commit: `feat(web): blog post layout with a left contents rail`.

### Task 4: Post ending and share card

**Files:**
- Create: `apps/web/app/components/blog/PostEnd.tsx`, `post-end.test.tsx`
- Modify: `apps/web/app/blog/[slug]/page.tsx`, `blog.module.css`, `apps/web/app/blog/[slug]/opengraph-image.tsx`, `opengraph-image.test.ts`
- Delete: `apps/web/app/components/blog/PostPrevNext.tsx` and its uses and tests, once nothing imports it.

**Interfaces:** `PostEnd({ post, related })` where `related: readonly Post[]` (the page passes `getRelatedPosts(post.slug, 3)`). Renders `<footer>`: an "About the author" section (visually hidden `h2`; photo, name, role, bio, profile links with `rel="me noopener"`), the Next step card when `post.next` exists (eyebrow "Next step", the label, an arrow), the tag chips linking to `/blog/tags/<tag>`, then "Keep reading" (`h2`) with up to three cards: cover, date, title. `BlogCta` stays below, unchanged.

- [ ] **Step 1: Failing tests.** With `next`: both cards render and the link has the `href`. Without `next`: no "Next step" text, and the row carries no `data-has-next`. With no related posts: no "Keep reading". Tags link to their tag pages. The share-card test asserts the card includes the post's cover motif and the author's name.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement to match the ending in `figures-and-ending.html`. Remove the pager and the "Related posts" section from the page. Add the cover and author to the share card, keeping the `ogImage` override in `app/seo/resolve.ts` working.
- [ ] **Step 4:** Tests PASS; `git grep PostPrevNext apps/web` is empty.
- [ ] **Step 5:** Commit: `feat(web): post ending with author, next step and keep reading`.

### Task 5: Figure frame and kit

**Files (all under `apps/web/app/components/blog/figures/`):**
- Create: `Figure.tsx`, `use-radio-group.ts`, `Stepper.tsx`, `BeforeAfter.tsx`, `SideBySide.tsx`, `figures.module.css`, `lazy-figures.tsx`, `lead-figures.tsx`, `blog-mdx-components.tsx`, and a test beside each component.
- Modify: `apps/web/app/blog/[slug]/page.tsx` (pass the blog MDX map; render the lead figure).
- Reference for behaviour: the same-named files in `/Users/blove/repos/angular-agent-framework/apps/website/src/components/blog/figures/`. Reuse the behaviour, not the CSS.

**Interfaces (Produces):**

```ts
Figure({ number: number | string; caption: string; width?: "text" | "wide" | "full"; children })
// <figure data-figure data-width> … <figcaption id="figure-N-caption"><b>Figure N.</b> caption</figcaption>
// throws if caption.trim() === ""
useRadioGroup<T extends string>(options: readonly T[], initial: T):
  { value: T; groupProps; optionProps(option: T) }   // one tab stop; arrows, Home, End move and select
useStepper(length: number, initial?: number):
  { index; atStart; atEnd; next(); back(); reset(); playing; play(); stop() }
StepperControls({ stepper, label })                 // Start over, Back, Next, Play; result in role="status"
BeforeAfter({ before, after, beforeLabel?, afterLabel? })           // server component
SideBySide({ children }) / SideBySidePane({ label, children })      // server components
blogMdxComponents: MDXComponents                    // Figure, BeforeAfter, SideBySide, SideBySidePane + lazy figures
leadFigures: Record<string, ComponentType>          // keyed by frontmatter leadFigure
```

A build-time check (a Vitest test over every post's MDX source is enough) fails when a post repeats a figure number or names a `leadFigure` that isn't registered.

- [ ] **Step 1: Failing tests.** `Figure`: renders "Figure 2." and the caption; `data-width` defaults to `text`; a blank caption throws. `useRadioGroup`: only the selected option has `tabIndex 0`; ArrowRight selects the next and wraps; Home and End select the ends; `initial` is selected on first render. `useStepper`: `next` stops at the end; `back` stops at the start; `reset` returns to `initial`; with `prefers-reduced-motion` `play()` jumps to the end state. `StepperControls`: Back is disabled at the start, Next at the end. `BeforeAfter` and `SideBySide`: render both labelled panes with no client code (`"use client"` absent from the file). Post scan: no post repeats a figure number.
- [ ] **Step 2:** Run `pnpm --dir apps/web test -- app/components/blog/figures`. Expected: FAIL.
- [ ] **Step 3:** Implement. Light style per the mockup. Each figure stacks to one column at 767px with `--space-4` padding and never causes sideways page scroll at 320px. `lazy-figures.tsx` exports client figures through `next/dynamic` importing from each post folder's `index.ts`, so one post's figures are one chunk.
- [ ] **Step 4:** Tests PASS; typecheck passes.
- [ ] **Step 5:** Commit: `feat(web): blog figure frame and first kit pieces`.

### Task 6: The 0.15 post's scenario and figures

**Files (under `apps/web/app/components/blog/figures/release-0-15/`):**
- Create: `capture.mts` (the recording script), `capture.json`, `scenario.ts`, `scenario.test.ts`, the figure components, `index.ts`
- Modify: `lazy-figures.tsx`, `blog-mdx-components.tsx`

**What the figures prove** (both claims are in the current post):
- **Figure 1, a stepper over one tool call's events.** Step through a recorded sequence and watch the step's status settle. It opens on the surprising ending: a cancelled run settles its open call as `cancelled`. A radio group switches between the endings the post lists (completed, failed, parked by an interrupt, cancelled). Source of truth: the shared fixtures and the fold helper in `@b4run/sdk/testing` (read `packages/sdk/src/testing/index.ts`, `tool-step-fixtures.ts`, `fold-tool-step-events.ts`).
- **Figure 2, before and after for a failed call's label.** Without `display.failed` the row reads `searchCorpus failed`; with it, `Couldn't find KXYZ`.

- [ ] **Step 1:** Write `capture.mts`: in a scratch folder, install `@b4run/sdk@0.15.0` from npm, fold each shared tool-step fixture's events with the published helper, and write the event lists and the folded state after each event to `capture.json`. Run it once; commit the script and the JSON. If `@b4run/sdk@0.15.0` lacks a fixture the figure needs, stop and report; do not substitute the workspace version silently.
- [ ] **Step 2: Failing test** `scenario.test.ts`: every status, label and event name in `scenario.ts` appears in `capture.json` for the same fixture and step; the post's MDX uses each figure exactly once and contains each scenario string it quotes verbatim.
- [ ] **Step 3:** Run it. Expected: FAIL.
- [ ] **Step 4:** Write `scenario.ts` and the figures, reading only from the scenario. Register them.
- [ ] **Step 5:** Test PASS (the "post uses each figure" assertions pass after Task 7; mark them `it.todo` until then and enable them there).
- [ ] **Step 6:** Commit: `feat(web): 0.15 post figures from a recorded 0.15.0 run`.

### Task 7: Rewrite the 0.15 post (done by the lead, not delegated)

**Files:** Modify `apps/web/content/blog/2026-10-22-b4-0-15-give-each-step-a-contract.mdx`; enable the todo assertions in `release-0-15/scenario.test.ts`.

- [ ] **Step 1:** Write the brief: the idea in one sentence ("a tool call has one status with one ending, so the chat you watch and the thread you restore agree"), the reader, the two figures and their claims, what stays out and where it is covered.
- [ ] **Step 2:** Rewrite to the guide's shape: the idea in the first paragraph; a version line; question headings; Figure 1 and Figure 2 with full-sentence captions; the other 0.15 changes as short sections that link to their docs; `## What still needs care`; `## Conclusion`; an invitation. Add frontmatter `kind: release` (implicit), `cover`, and `next: { label: "Read the step events contract", href: "/docs/ag-ui#step-events" }`. Keep every factual claim the current post makes unless a run shows it false; list anything false in the PR.
- [ ] **Step 3:** Run each command and code sample in the post against `@b4run/*@0.15.0` in a scratch folder.
- [ ] **Step 4:** `pnpm --dir apps/web test -- app/components/blog` PASS; `node scripts/check-docs.mjs` PASS.
- [ ] **Step 5:** Commit: `docs(blog): rewrite the 0.15 post around the tool-step contract`.

### Task 8: Blog guide and pointers

**Files:**
- Create: `apps/web/content/blog/AGENTS.md`, `apps/web/app/components/blog/post-ideas.test.ts`
- Modify: root `AGENTS.md` ("Where things live"), `apps/web/AGENTS.md` (add a line below the generated Next.js block, never inside it), `CONTRIBUTORS.md` if it describes the blog.

- [ ] **Step 1: Failing test** `post-ideas.test.ts`: every post slug from `getAuthoredPosts()` appears in a table row of `apps/web/content/blog/AGENTS.md`, and the table names no slug that doesn't exist.
- [ ] **Step 2:** Write the guide, adapting `/Users/blove/repos/angular-agent-framework/apps/website/content/blog/AGENTS.md` section by section to this repo: paths under `apps/web`, the kit as built in Task 5, the truth rules as in the spec (workspace replay for current behaviour; a committed recording for release posts; pre-rename posts verified against `@b4run/*@0.8.28`), the voice rules written out in full, no word limit, no `updated` date on rewrites, JSX expression props allowed, the verification commands from Task 10, and the hand-off rules. Fill the idea table for all 15 posts; mark the 14 unrewritten ones "to be confirmed in its batch brief". Confirm the loader ignores `AGENTS.md` (it reads only `.mdx`).
- [ ] **Step 3:** Test PASS. Add the pointers.
- [ ] **Step 4:** Commit: `docs(blog): add the blog guide for agents and contributors`.

### Task 9: Browser spec and page weight

**Files:** Create `apps/web/e2e/blog-post.spec.ts`, `apps/web/scripts/measure-blog-weight.mjs`.

- [ ] **Step 1:** Write the spec against the 0.15 post, using the helpers in `apps/web/e2e/measure.ts`: at 320, 768 and 1440 no sideways page scroll; at 1440 the rail is left of the article and a paragraph is at most 600px, a code block at most 720px, the wide figure at most 860px; at 768 the rail is hidden and the mobile contents is present; Figure 1's radio group and stepper work by keyboard and announce a result; with JavaScript disabled both figures show their opening state; the page loads no figure chunk from another post, and `/blog` and `/docs/getting-started` load no figure chunk at all.
- [ ] **Step 2:** Write `measure-blog-weight.mjs <baseUrl> <path…>`: for each path, total transferred JS and CSS bytes, printed as a table. Model: Threadplane's `apps/website/scripts/measure-blog-weight.mjs`.
- [ ] **Step 3:** `pnpm --filter @b4run/web build`, then `pnpm --dir apps/web test:browser -- blog-post.spec.ts`. Expected: PASS.
- [ ] **Step 4:** Measure weight on a build of `main` and on this branch for the 0.15 post, `/blog` and `/docs/getting-started`; record both tables for the PR.
- [ ] **Step 5:** Commit: `test(web): browser spec and page-weight script for blog posts`.

### Task 10: Verify and open the PR

- [ ] **Step 1:** `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm test --maxWorkers=2`, `node scripts/check-docs.mjs`. All pass; read the output.
- [ ] **Step 2:** `pnpm --dir apps/web seo:lastmod` (content must already be committed), commit the manifest, then `pnpm --dir apps/web seo:lastmod:routes` passes.
- [ ] **Step 3:** Look at the 0.15 post at 320, 1024 and 1440, `/blog`, and the share card at `/blog/b4-0-15-give-each-step-a-contract/opengraph-image`. Operate every control. Save screenshots for Brian.
- [ ] **Step 4:** A fresh reviewer with the guide, the post and the SDK source looks for false claims, invented events and lines Brian wouldn't write. Fix what they find.
- [ ] **Step 5:** Push and open the PR with: the idea, reader and figures of the 0.15 post; what was cut or found wrong; calls made on Brian's behalf; page weight before and after; what was run. Do not merge.
