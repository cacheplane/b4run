# Blog layout, figures and rewrites: design

Date: 2026-12-31. Owner: Brian Love. Status: awaiting approval.

## Intent

The Threadplane blog (`~/repos/angular-agent-framework`, `apps/website`) was
rebuilt in December 2026: a new post layout, a kit of operable figures checked
against real runs, a written blog guide, and every old post rewritten to it.
This project brings those learnings to the b4.run blog (`apps/web`).

The reason is the same as there. A post should teach one idea a developer can
use and show it working. Brian's bar: a reader finds it "extremely high
quality, detailed presentation, focused, and also very informative. Polished."

The source of the learnings, to read before building:

- `apps/website/content/blog/AGENTS.md` in the Threadplane repo (the blog guide).
- `apps/website/src/components/blog/` and `apps/website/src/styles/blog-post.css`,
  `blog-figures.css` there (layout, post ending, figure kit).
- Threadplane PRs #1854 (layout and kit), #1859 (per-post figure loading, guide).

## Goals

1. A new post page: centred header, contents rail on the left, an article
   column with three width tiers, and a new post ending.
2. A figure system: a numbered frame with a required caption, light in style,
   and a small kit of operable pieces that grows with the posts.
3. Generated cover art for every post, used on the index, in "Keep reading"
   and on the share card.
4. The newest post (0.15) rebuilt on all of the above, as the reference post.
5. A blog guide for agents and people, so future posts match without being told.
6. All 14 older posts rewritten to the guide, in batches.

## Non-goals

- No change to docs pages, the homepage or site navigation.
- No change to post slugs, titles or dates. Links and search results depend on them.
- No port of the whole Threadplane figure kit up front. Pieces arrive when a post needs them.
- No word limit. (Brian's decision; see "Decisions".)
- No change to RSS structure, tag pages' URLs, or SEO resolvers beyond what the new fields need.

## Anti-goals

- A figure that decorates. Each one proves a claim, or it goes.
- A figure or code sample that shows behaviour the released code doesn't have.
- A first-person event put in Brian's mouth that didn't happen.
- Figure code shipped to pages that don't use it (other posts, `/blog`, docs).
- Merging prose Brian hasn't approved. Merging publishes.

## Constraints

- `apps/web` uses CSS modules, the tokens in `app/styles/tokens.css` and the
  `data-ui` primitives in `app/styles/ui.css`. Threadplane uses global CSS and
  different tokens, so its code is a reference for behaviour, not a source to copy.
- Posts are MDX modules imported by `app/blog/[slug]/page.tsx`
  (`@next/mdx`), so JSX expressions in props work here. Threadplane's
  "props must be strings" rule does not apply.
- The repo's Definition of Done in the root `AGENTS.md` applies, including the
  SEO lastmod manifest: regenerate `apps/web/app/seo/lastmod.generated.json`
  after committing content, in the same PR.
- Examples and posts use gpt-5-family models only.
- `scripts/check-docs.mjs` scans `apps/web/content` for banned phrases.
- User-facing package changes need a changeset; `@b4run/web` content does not
  publish, so check `scripts/check-changesets.mjs` before adding one.

## Approaches

**A. Port Threadplane's components and CSS.** Fastest to a first render, but it
brings a second styling system and token set into `apps/web`, and its design
system tests (`app/styles/design-system.test.ts`) would fight it.

**B. Rebuild in b4.run's system, reusing Threadplane's behaviour.** (Chosen.)
The layout, figure frame and kit are written with CSS modules and b4.run
tokens. The parts that are behaviour rather than look are carried over in
substance: the radio group with one tab stop, the stepper, focus moves when a
control disappears, a meaningful server-rendered first state, reduced motion,
per-post lazy loading. Costs more than A, and leaves one system.

**C. Layout only now, figures later.** Rejected: Brian chose full rewrites with
interactive figures, and the layout's width tiers only make sense with figures.

Brian left the how to the builder; B is the builder's call.

**Kit scope.** Grow per batch (chosen) rather than port all twelve pieces first.
The foundation ships the frame and what the 0.15 post needs; each batch adds
what its posts need. This keeps unused code out and lets each piece be shaped
by a real post.

**Delivery.** Brian first asked for one PR, then chose full rewrites "in
batches". So: one foundation PR, then three rewrite PRs. (Builder's proposal;
Brian has not objected.)

## Decisions Brian made

Mockups are in `.superpowers/brainstorm/1958-1798740827/content/`
(`post-layout.html`, `figures-and-ending.html`, `blog-index.html`; not committed).

1. **Depth:** full rewrites of every post to the guide, with interactive figures, in batches.
2. **Post layout:** option B. Centred header; contents rail left; article on the right.
3. **Figure style:** light. A figure sits on `--color-surface` with white
   inner panes and `--color-relay-tint` for the selected or surprising state,
   so it never looks like a (dark) code block.
4. **Length:** no word ceiling. One idea per post still holds.

Shown to Brian as proposals and not objected to (treat as accepted, easy to change):

5. **Post ending:** author card beside a "Next step" card, then tags, then
   three "Keep reading" cards with covers. It replaces the Previous/Next pager
   and the "Related posts" grid. The "Build your own agent" panel (`BlogCta`)
   stays below it unchanged.
6. **Blog index:** each card gains its cover and a kind label; the featured
   card gains a cover. Tag chips and the three-column grid stay.

## The design

### Post page (`app/blog/[slug]/page.tsx`)

- **Header**, centred, above the columns: back link, an eyebrow (kind chip,
  version for a release, date, updated date when present, reading time), the
  title, the description as the lede, then the author's photo, name and role.
  Tags move from the header to the ending.
- **Columns** from 1024px: a sticky contents rail on the left (about 200px,
  built from the post's H2s with the existing `DocsTOC`), then the article.
  Below 1024px the rail hides and the existing mobile contents disclosure opens
  the article. A post with no H2 gets neither.
- **Widths** inside the article, as tokens: running text 600px; code, tables,
  images and video 720px; figures `text` (600), `wide` (860) or `full` (the
  article column). Everything is left-aligned to the article column's edge.
- **Code blocks** get a language bar. Line numbers are left to the builder.
- **Lead figure:** an optional figure between the header and the columns,
  spanning the rail too, named by a `leadFigure` frontmatter key.
- **Ending:** as decision 5. The author card shows photo, name, role, a
  one-line bio and profile links. "Next step" comes from a `next` frontmatter
  field (`{ label, href }`) and is absent when the post has none.

### Figures

- `Figure`: the frame. Props: `number`, `caption` (required, a full sentence;
  an empty one fails the build), `width`. It renders a `<figure>` with a
  "Figure N." caption. Figure numbers are unique on a page.
- Kit pieces in the foundation: `useRadioGroup` (one tab stop, arrow keys, an
  `initial` choice that is also the no-JavaScript state), `Stepper`
  (`useStepper`, `StepperControls`), `BeforeAfter` and `SideBySide` (server
  components). Others (`ChatReplay`, `ChatRows`, `TraceTimeline`, `TrialGrid`,
  `CodeResult`) are added by the batch that first needs them.
- Every figure: opens on the state that surprises; renders that state on the
  server; works by keyboard; announces each result once; honours
  `prefers-reduced-motion`; stacks at 320px without sideways scroll; keeps
  spacing on the 4px grid via the space tokens; reads only from its post's scenario.
- Location: `app/components/blog/figures/`, one folder per post for its
  post-specific figures, `scenario.ts` and tests. Client figures load through
  `next/dynamic` per post, so a post loads only its own figure code.

### Truth

Each post with figures has a `scenario.ts` holding every value its figures
show, and a test that checks the scenario against (a) a recorded run of the
real feature, replayed with `@b4run/testing` and a scripted model, (b) the
example source the post quotes, and (c) the post itself: it uses each figure
and quotes the scenario's strings exactly. The recording and the script that
made it are committed. The post's own code and commands are run as a reader
would run them, against the published packages the post names.

**What CI replays (builder's call).** For a post about current behaviour, the
test replays the recording through the workspace packages, so the post fails
when the behaviour moves. For a release post, the recording is made once
against that published version in a scratch install, committed with the script
that made it, and CI checks only scenario against recording and post. A post
about a past version must not go red because main moved, and old packages are
not installed inside the web suite.

**Versions before the rename.** `@b4run/*` exists on npm from 0.8.28;
0.4.0 to 0.8.21 were published under the project's earlier package scope, and
git tags stop at that scope's 0.8.21. (The earlier name is not written here:
the repository's brand check fails on it in any tracked file.) For the 0.4 and 0.8 posts (and code in the four
pre-rename concept posts), see "Settled after the builder check".

**Briefs (builder's call, following Threadplane's guide).** Each batch's briefs
(the idea, the reader, the figures, what is cut) go to Brian before any figure
is built. Three posts are titled as several ideas ("20 questions", 0.8, 0.12),
so the choice of the one idea is his to confirm.

### Cover art and share card

A small set of generated motifs (six, as on Threadplane: for example records,
stack, flow, grid, orbit, split), drawn in ink, surface and the relay green. A
`cover` frontmatter key picks one; without it the post gets a stable rotation.
The cover appears on index cards, the featured card, "Keep reading" cards and
the generated share card (`app/blog/[slug]/opengraph-image.tsx`).

### Frontmatter additions (`post-index.ts`)

`next` (`{ label, href }`), `cover`, `leadFigure`, and `kind`
(`release` | `explainer` | `tutorial`; default from `type`, replacing today's
"Essay" label). Authors gain `role`, `bio` and profile links. Existing fields
keep their meaning.

### The blog guide

`apps/web/content/blog/AGENTS.md`, adapted from Threadplane's, covering: what
the blog is for; picking one idea, with a table of which post owns which idea
and a test that every post has a row; how a post reads (the voice rules,
written out here because b4.run has no separate voice guide); the shape of a
post (idea first, question headings, "What still needs care", `## Conclusion`,
an invitation rather than a call to action); how it looks; truth; the figure
kit; what every figure must do; frontmatter and art; rewriting an old post;
several posts at once; verification; hand-off. No word limit. The root
`AGENTS.md` "Where things live" and `apps/web/AGENTS.md` point to it.

### The 0.15 post

Rewritten to the guide as the reference: the idea in the first paragraph,
question headings, figures built from a recorded 0.15 run (the tool-step
contract across its endings is the candidate lead idea), a short "What still
needs care", `## Conclusion`, and `next`. Its prose goes to Brian as a draft.

### Rewrite batches

Each is its own PR, after the foundation merges. Briefs for a batch are
written and read side by side before any figure is built.

| Batch | Posts |
|---|---|
| Releases | 0.4, 0.8, 0.12, 0.13, 0.14 |
| Concepts | why-we-built-b4, app-router-for-ai-agents, eve-validates-the-shape, b4-at-the-edge, what-is-a-software-factory |
| Builds | build-a-code-fixing-agent-you-can-read, how-we-built-navlog, first-class-copilotkit, 20-questions-on-ai-engineering |

For each rewrite: slug, title and date stay; claims are tested against a real
run and what was wrong is listed in the PR; screenshots that figures replace
are deleted with anything only they used; links from other posts stay true.
A release post describes a past version, so its code is checked against that
published version, not main. The navlog post's existing diagrams
(`figures`' predecessor in `app/components/blog/diagrams/`) move into the figure system.

### Verification

Unit tests for components, the post index and scenarios; the web suite, lint,
typecheck and build; a Playwright spec for the post page and figures at 320,
768 and 1440 (rail, widths, each interaction, no-JavaScript reading, only the
post's own figure code loaded); page weight before and after for the post,
`/blog` and a docs page; the lastmod manifest regenerated. A reviewer who
didn't write the post checks it for false claims and lines Brian wouldn't write.

## Found in the repo (for the plan)

- `DocsTOC` lists H2 and H3 and hides below 1280px; the blog needs an H2-only
  variant shown from 1024px that leaves docs unchanged.
- `app/components/mdx/CodeBlock.tsx` already derives a language label; the
  blog's language bar is styling.
- `app/styles/design-system.test.ts` pins `blog.module.css` rules and exempts
  `blog/diagrams/`; it changes with the layout and the diagram move.
- `apps/web/e2e/` serves a production build; `test:browser` runs in no CI
  workflow, so the new spec is a local gate.
- There is no page-weight script; Threadplane's `measure-blog-weight.mjs` is the model.
- `@b4run/web` is private, so no changeset.
- The site is light-only; figures need no dark variant.
- Author links: GitHub `blove`, X `blovedev`, LinkedIn `blove`.
- The featured card shows the newest non-release post, so 0.15 is not featured.
- Only the 0.12, 0.14 and CopilotKit posts contain screenshots.

## Settled after the builder check

1. **No `updated` date on rewrites** (Brian: "not necessary"). A rewritten
   post keeps its original date alone.
2. **Pre-rename posts are verified against `@b4run/*@0.8.28`**, the earliest
   version a reader can install under the name the post uses, and the post
   says so. (Builder's call; Brian was asked and did not answer this one.
   Confirm it in the Releases batch brief before recording.)

## Left to the builder

- Component and file names, CSS structure, exact breakpoints and spacing.
- The cover motifs' drawing and the rotation rule.
- Whether code blocks get line numbers.
- Which existing tests to adapt or retire (`post-cards.test.ts`,
  `PostPrevNext`, related-posts logic).
- Which figures each post gets, proposed in that post's brief.
- Author role and bio wording, as a draft for Brian.

## Hand-off rules

Captions and all prose go to Brian as drafts with pictures of the figures. No
PR merges without his yes. Sub-agents on Opus do the mechanical implementation
work, as Brian asked.
