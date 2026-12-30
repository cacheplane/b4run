# Website design system

How b4.run (`apps/web`) is styled, and how to add to it without breaking the
alignment. The brand itself (logo, color roles, voice, the "never" list) is in
[`guidelines.md`](./guidelines.md). This page is the implementation contract.

The rule behind every other rule: **one token per decision, one helper per
layout job.** Pages choose from the system. They do not restate it.

## File map

| File | Holds |
| --- | --- |
| `apps/web/app/globals.css` | Layer order and imports. Nothing else. |
| `apps/web/app/styles/tokens.css` | The one `@theme static` block (color, type, radius), then `:root` for space, layout, controls, focus ring and easing, with their breakpoints. |
| `apps/web/app/styles/base.css` | `html` and `body`, `::selection`, the global `:focus-visible` ring, text wrapping, the skip link. |
| `apps/web/app/styles/ui.css` | Layout helpers and `data-ui` primitives, the code frame, callouts, tables, tabs, steps, docs chrome, the off-site arrow. In `@layer components`, so a Tailwind utility or a CSS module wins over a default. |
| `apps/web/app/styles/prose.css` | MDX prose under `.prose-b4`: headings, lists, links, inline code, the reading measure. Also in `@layer components`. |
| `apps/web/app/styles/api-reference.css` | The API reference pages. |
| `apps/web/app/styles/syntax.css` | Generated syntax color classes. Do not edit. |
| `apps/web/app/styles/print.css` | Print only. |
| `apps/web/lib/design-tokens.ts` | `COLOR`, a TypeScript mirror of the color roles for places that cannot read CSS variables (Open Graph images, `viewport.themeColor`), and `SHIKI_FOREGROUNDS`. |
| `apps/web/lib/shiki-theme.ts` | `b4-family`, the single syntax theme. |
| `apps/web/lib/design-system-checks.ts` | `themeTokens` and `contrast`, used by the test. |
| `apps/web/app/components/ui/` | `Button`, `Card`, `CopyCommand`, `Icon`, `SiteLink`. |
| `apps/web/app/components/ReadingLayout.tsx` | The three-column docs and blog post shell. |
| `apps/web/app/styles/design-system.test.ts` | The test that holds all of this in place. |

CSS modules hold the layout of one component or page and read tokens through
`var(--…)`.

## Tokens

Names are roles. Tailwind turns each `--color-x` into `bg-x`, `text-x`,
`border-x` and `decoration-x`, each `--text-x` into `text-x` (size, line height,
tracking and weight together), and each `--radius-x` into `rounded-x`.

### Color

| Token | Value | Use |
| --- | --- | --- |
| `page` | `#ffffff` | Page |
| `surface` | `#f7f7f8` | Cards, panels, docs sidebar |
| `surface-raised` | `#ececee` | Chips, hover and pressed, inline code |
| `rule` | `#e8e8e8` | Hairlines. Never a control boundary |
| `rule-strong` | `#8a8a8e` | Input and control borders |
| `ink` | `#0d0d0d` | Text, primary buttons |
| `ink-muted` | `#5d5d5d` | Secondary text |
| `focus` | `#0d0d0d` | Focus ring |
| `relay` | `#b4ce37` | Lime. Fill only |
| `relay-tint` | `#eef4d0` | Active nav, selected, tip |
| `relay-ink` | `#2f3a0c` | Text on `relay-tint` |
| `panel` | `#0d0d0d` | Code background |
| `panel-strip` | `#161617` | Strip inside a code panel |
| `panel-ink` | `#ececec` | Code text |
| `panel-muted` | `#b8b8bc` | Labels, captions, punctuation |
| `panel-dim` | `#9c9c9c` | Line numbers, comments, inactive tabs |
| `panel-rule` | `#262628` | Rules inside a code panel |
| `panel-accent` | `#b4ce37` | Keywords, highlighted line, copied state, focus |
| `panel-removed` | `#f0ae95` | Removed lines, copy errors |
| `ok`, `ok-tint` | `#1f6f3f`, `#e3efe4` | Status only |
| `warn`, `warn-tint` | `#8a5100`, `#fff1ce` | Status only |
| `danger`, `danger-tint` | `#962e1f`, `#fbe8e5` | Status only |

Contrast ratios for each pair are in
[`guidelines.md`](./guidelines.md#contrast).

### Type

| Token | Size / line height | Tracking | Weight |
| --- | --- | --- | --- |
| `text-display` | `clamp(42px, 5vw, 64px)` / 1.04 | -0.035em | 600 |
| `text-section` | `clamp(34px, 4vw, 48px)` / 1.08 | -0.035em | 600 |
| `text-h1` | 44px / 1.08 (36px below 768px) | -0.035em | 600 |
| `text-h2` | 30px / 1.2 (26px below 768px) | -0.025em | 600 |
| `text-h3` | 22px / 1.3 (20px below 768px) | -0.02em | 600 |
| `text-lede` | 19px / 1.55 | | |
| `text-body` | 17px / 1.6 | | |
| `text-body-docs` | 16px / 1.75 | | |
| `text-control` | 15px / 1.4 | | |
| `text-small` | 14px / 1.5 | | |
| `text-code` | 13px / 1.65 | | |
| `text-micro` | 12px / 1.5 | | |

`--font-sans` is Hanken Grotesk and `--font-mono` is JetBrains Mono, both loaded
with `next/font/google` in `app/fonts.ts`. Only the normal Hanken face is
preloaded. The code face and the italic load when a page uses them.

The italic is Hanken Grotesk's own, at weight 400, so set italic text at 400. Any
other weight in italic is drawn by the browser from that face.

### Radius, space and layout

| Token | Value |
| --- | --- |
| `--radius-control` / `menu` / `frame` / `card` / `panel` / `pill` | 8 / 12 / 16 / 20 / 28 / 999px |
| `--space-N` | N x 4px, for N = 1 to 6, 8, 9, 10, 12, 14, 16, 20, 24. Only the steps in use are declared |
| `--container-page` | 1180px, including gutters |
| `--container-docs` | 1440px: the docs sidebar, article and outline |
| `--site-gutter` | 16px, 24px from 768px, 32px from 1024px |
| `--site-section-gap` | 64px, 96px from 1024px |
| `--panel-inset` | 24px, 40px from 768px, 48px from 1024px. A panel as wide as the container |
| `--panel-inset-half` | 24px, 32px from 768px. One of two panels in a row |
| `--card-inset` | 24px |
| `--tile-inset` | 20px. Small tiles in a dense grid |
| `--card-gap` | 16px. Between sibling panels, cards and tiles, on both axes |
| `--header-h` | 64px, a 63px bar and a 1px rule |
| `--sidebar-width` | 232px, 264px from 1024px |
| `--toc-width` | 192px, shown from 1280px |
| `--column-reading` | 760px |
| `--prose-max` | 70ch |
| `--control-sm` / `md` / `lg` | 32 / 36 / 44px |
| `--ring-width`, `--ring-offset` | 2px, 2px |
| `--ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` |

`--app-*` holds Agent Workspace's own colors, for the redrawn app in
`app/components/home/` only. The site never uses them for itself.

Tailwind's own radius and shadow scales are reset to `initial`, so `rounded-md`
or `shadow-sm` produces no CSS, and the test rejects it.

## Layout helpers

Plain attributes. No React wrapper is needed.

| Attribute | Job |
| --- | --- |
| `data-ui="container"` | The page column. The header, every section and the footer use it. `data-size="reading"` narrows it to the article column. |
| `data-ui="section"` | One section gap. Only the first of a run of siblings has top padding, so a gap never doubles. |
| `data-ui="section-heading"` | An `h1` or `h2` at the `section` rank and an optional muted sentence. `data-align="center"` centers it. |
| `data-ui="panel"` | Large borderless panel, 28px radius, padded by `--panel-inset`. `data-size="half"` is for two panels in a row. `data-tone="tint"` makes it lime, once per view. |
| `data-ui="frame"` | Screenshot or media frame, 16px radius. |
| `data-ui="rows"` | A list with a hairline above each child. |
| `data-ui="text-link"` | "Read the docs ›". CSS draws the chevron. |

```tsx
<section data-ui="section" aria-labelledby="sync">
  <div data-ui="container">
    <div data-ui="section-heading">
      <h2 id="sync">An agent is a folder.</h2>
      <p>One muted sentence.</p>
    </div>
    <div data-ui="panel">
      <a data-ui="text-link" href="/docs">
        Read the docs
      </a>
      <div data-ui="frame">…</div>
    </div>
    <ul data-ui="rows">
      <li>…</li>
    </ul>
  </div>
</section>
```

## Primitives

| Component | Markup | Notes |
| --- | --- | --- |
| `Button` | `data-ui="button"` with `data-variant` and `data-size` | `primary` (default, ink), `accent` (lime, the one download action in a page's content), `secondary`, `ghost`. 44px high by default. `md` is 36px and `sm` 32px from 1024px, and both are 44px below it. `icon` is a 44px round. Renders an `<a>` when given `href`. |
| `SiteLink` | `next/link` or `<a>` | Off-site links open a new tab, and a visually hidden note says so. CSS draws the arrow after it, so markup never contains one. Icon-only links add `data-no-arrow`. |
| `Card` | `data-ui="card"` | Surface, 20px radius. A link card goes to `surface-raised` on hover. |
| `CopyCommand` | `data-ui="copy-command"` | The whole chip copies. The command is 13px, 12px below 768px. `variant="dark"` inside a code panel. |
| `Icon` | `data-ui="icon"` | 16px, or 20px with `size="md"`. 1.5 stroke. Use it for every arrow and play mark. |
| | `data-ui="chip"` | Filter pills. Active is `aria-current="page"`. |
| | `data-ui="nav-item"` | Sidebar and outline rows. Active is `aria-current`, `relay-tint` and weight 600. The outline beside an article keeps one weight, so entries never rewrap while you scroll. |
| | `data-ui="nav-group"` | The disclosure row that heads a sidebar group. |
| | `data-ui="segmented"` | The App and Framework switch in the docs sidebar. |
| | `data-link-card` | A card that is one link: title, muted line, arrow. |
| | `data-ui="icon-button"` | 44px round control in the header and mobile menu. |
| | `data-ui="kbd"` | Keycaps. |

**Code.** `data-code-frame` is the one dark panel, shared by MDX fences and
marketing pages. It restates `--color-ink`, `--color-ink-muted`, `--color-rule`,
`--color-rule-strong` and `--color-focus`, so children that use the generic roles
follow, and the focus ring inside it is lime.

**Header.** The Download button is `primary` on every route, at the same size and
place, except on `/framework`, where it is `ghost` so it does not compete with that
page's own "Get started". A page's own content may then use one `accent` button. The phone menu is a
view of its own, so its Download button is `accent`. On phones the bar shows the
ink Download button from 360px. A narrower bar has no room for it beside the logo
and two 44px icons, so there it is in the menu only. On a docs page the phone menu
opens with the documentation nav, and the site links follow.

**Arrows and symbols.** The web fonts have no ↗, ▶ or similar character. The
browser would take one from another font, and iOS may draw it as an emoji. Use an
`Icon` glyph in markup, or the same path as a CSS mask. `--glyph-arrow-up-right` in
`ui.css` is the off-site arrow, and the test keeps it equal to the icon.

**Links that open a new tab.** Use `SiteLink`, which says so to screen readers. The
arrow itself is never read out. A link that stays in the tab gets no note.

**Hover.** Put every `:hover` rule inside `@media (hover: hover)`. On a touch screen
a hover style stays after the tap and looks like a selected state. Keep
`:focus-visible` and selected states outside it. Hide keyboard hints on
`pointer: coarse`.

**Forced colors.** Windows High Contrast removes author backgrounds. The block at the
end of `ui.css` gives every borderless surface a `CanvasText` edge and every selected
item the `Highlight` fill. A new surface or selected state made only of a tint needs
a line there. Use system color keywords, which the color check allows. In a CSS
module, add the block to the module.

**Images in posts.** Add the file's pixel size to `POST_IMAGE_SIZES` in
`components/blog/PostImage.tsx`, which reserves the room. A test compares it with the
file. Every image but the first loads lazily.

**Error pages.** `app/error.tsx` and `app/global-error.tsx` share
`components/ErrorPage.tsx`, on the 404's layout. The global one replaces the whole
document, so it brings its own fonts and styles.

**Selected state.** The selected tab in `data-prose-tabs`, `data-code-tab` and
`data-ui="segmented"` has a 1px outline: ink on light, lime on the code panel.

**Prose.** Wrap MDX in `.prose-b4`. Direct text children stop at `--prose-max`.
Code, tables, callouts, steps, tabs and card grids fill the column, so every box
shares both edges.

**Headings in prose.** `mdx-components.tsx` wraps each `h2` and `h3` in a
`data-heading-row`, with its self-link (`data-heading-anchor`) after the heading
instead of inside it. The row carries the type and margins, so style the row to
change the space around a heading. The `#` shows on hover and focus, and always
where there is no hover.

**Callouts.** `data-callout-type` is `info`, `tip`, `warn` or `danger`, with a
`data-callout-label` and a `data-callout-body`.

## Films

A film is drawn on a fixed grid in the site's palette and type, on `surface`, with
lime as a fill only and no logos of other companies. Moves settle without bounce, the
camera holds while text is read, and the last frame is the first. Every film has a
poster with its width and height, and plays muted only while a third of it shows in a
visible tab. It has a Pause control, tells its story in a text label, and is the
poster alone under reduced motion, without JavaScript, or when it cannot load. If type
gets too small on a phone, render a taller cut. An app screen in a film shows the
words that app shows, even where they are plain. The
home film's sync badges in the Finder are the one exception, made by the owner: the app
does not draw them today, so no copy may claim it does. "Atomic" is said only of a private preview replacing the
one before it; the redesign spec lists the source and the limits. The home film is in `marketing/film`.

A narrated film is silent until the visitor asks for sound, and it speaks once. Sound
never starts by itself. Subtitles are on by default, set in `lede` in a band under the
picture that is as tall as the longest line, never over the picture. Controls for
pause, subtitles and sound sit together under the frame, at its right edge. The script
is one WebVTT file, and it is shown as a list wherever the film does not play. Its times
come from its words at the speaker's own pace, and the picture follows the words. A
caption is at most two lines on a phone; split a longer sentence at a breath.

Offer sound on the picture with a 44px ink pill that says its state and what a press
does ("Sound off · Turn on"), edged in white to stand clear of dark frames. If it would
cover an action in the film, give it a strip below the picture. Show it only when there
is a narrated file. A film over about 30 seconds gets chapters under the frame: 4px bars
in `rule` that fill with ink, over short names, one row or two rows of three on phones,
44px targets, `aria-current` on the one playing. Their times come from the film's shots.
A film belongs to the section it opens and takes no second heading.

## Changing the syntax theme

1. Edit `apps/web/lib/shiki-theme.ts`. Every foreground needs 4.5:1 on
   `#0d0d0d`.
2. List any new foreground in `SHIKI_FOREGROUNDS` in `lib/design-tokens.ts`.
3. Regenerate `syntax.css` from the repository root:

```sh
pnpm --dir apps/web exec vitest --run -u app/components/docs/docs-syntax-theme.test.ts
```

## Open Graph images

`app/opengraph-image.tsx`, `app/framework/opengraph-image.tsx`,
`app/og/docs/docs-image.tsx` and `app/blog/[slug]/opengraph-image.tsx` render with
`next/og`. They cannot read CSS
variables, so colors come from `COLOR`. They cannot load web fonts either, so
they read static font files from `public/brand/identity/fonts/`. If you change
which font file or logo an image reads, change `outputFileTracingIncludes` in
`next.config.ts` to match. Images are 1200 by 630.

## Adding a page

1. Render `<main id="content" tabIndex={-1}>`. The skip link targets it.
2. Build the page from sibling `data-ui="section"` elements, each with one
   `data-ui="container"` inside. Do not set a maximum width or side padding of
   your own.
3. Use one `h1`. The hero of a marketing page uses `text-display`. An index or
   utility page without a hero, such as the blog index and the 404, uses the
   `section` rank. Docs, API pages, blog posts and other pages to read use
   `text-h1` through `.prose-b4`.
4. On a marketing page, give each section an `h2` through `section-heading`, with
   one sentence below it and nothing above it. Use `text-h3` inside panels. On a
   page to read every `h2` is `text-h2`, also below the article, so nothing is
   larger than the title.
5. Space things with `--space-*` or the matching Tailwind step. In a CSS module,
   use the variables. Pad and separate surfaces with the inset and gap tokens.
6. Add the route to the SEO registry (`app/seo/registry.ts`), and to the sitemap
   if it should be indexed.
7. Go through the checklist below.

A docs page is an MDX file with a route wrapper, a `nav.ts` entry and an SEO
entry. It gets its layout from `ReadingLayout`.

## Alignment checklist

- [ ] The left and right edges of the header, every section and the footer agree
      within 1px.
- [ ] The section gap appears once between sections, never twice and never zero.
- [ ] No heading is larger than one that outranks it on the same page, at any width.
- [ ] At most one lime button is in view.
- [ ] Headings of the same rank have the same size, tracking and gap below on
      every page.
- [ ] In docs, prose, code, tables, cards and the previous and next links share
      one left edge.
- [ ] Paired cards have equal heights, and their actions sit on one line
      (`margin-top: auto`).
- [ ] Every padding, margin and gap is a multiple of 4px.
- [ ] Controls get their height from `min-height`, not from vertical padding.
- [ ] A radius is smaller than the radius it sits inside.
- [ ] Nothing scrolls sideways except code and wide tables, inside themselves.

## What the test enforces

`app/styles/design-system.test.ts` reads the CSS and every non-test `.ts`,
`.tsx`, `.css` and `.webmanifest` file in `app/` and `lib/`, plus
`mdx-components.tsx` and `public/site.webmanifest`.

It pins:

- Every color value, and the number of color roles.
- Every type rank: size, line height, tracking and weight, and the phone sizes.
- The six radii, and that Tailwind's radius and shadow scales are reset.
- That Hanken Grotesk and JetBrains Mono are the only `next/font/google` imports.
- That each `--space-N` is N x 4px, and the container, gutters, section gap,
  header, sidebar, outline, control heights and focus ring.
- The panel, card and tile insets and the card gap, at each breakpoint.
- That the section gap is applied once between siblings.
- The layout rules nothing else would notice losing: `overflow-x: clip` on the body,
  the sticky header and rails, and the anchor offset.
- The forced-colors rules for surfaces, selected states and buttons.
- That `COLOR` in `design-tokens.ts` matches the CSS exactly.
- 4.5:1 for the listed text pairs and every syntax color, and 3:1 for focus rings
  and control borders.

It rejects:

- Lime as a text color (`color: var(--color-relay)` or `text-relay`).
- Hex values from the two earlier palettes, and retired token and class names.
- Any `rounded-*` utility or `border-radius` that is not a radius role (`0` and
  `50%` are allowed).
- Shadows, backdrop filters and gradients.
- Uppercase or positively letter-spaced labels. Open Graph images are exempt from
  this one check.
- A left border of 3px or more.
- A hex color outside `tokens.css`, `syntax.css`, `shiki-theme.ts`,
  `design-tokens.ts`, the Open Graph image files and `site.webmanifest`.
- Named or functional colors (`white`, `rgb()`, `hsl()`, `oklch()`) in any
  stylesheet except `tokens.css` and `print.css`.
- A font size that is not a type token or relative to its text. The redrawn Mac
  app, the blog's SVG diagrams and Open Graph images are exempt.
- Padding, margin or gap off the 4px grid. 1px and 2px corrections are allowed.
- A media query at any width but 768, 1024 or 1280px, and just below each.
  Container queries are allowed. A new exception needs its reason in the test.
- A second `@theme` block.
- A `:hover` rule outside `@media (hover: hover)` in the shared stylesheets, the
  header, the footer and the blog.
- A literal ↗ in markup, and `focus-visible:` ring or outline utilities.
- A `var(--…)` or color utility that names a token nobody declared.

It does not measure a rendered page. Alignment, overflow, target size and heading
order need the checks below.

## Checking your work

Look at the page. Start the site with `pnpm --dir apps/web dev`, then take full
page screenshots at **320, 375, 768, 1024, 1440 and 1920px** wide and read them.
Then measure:

- `document.documentElement.scrollWidth` is no larger than `clientWidth` at every
  width.
- Container edges agree, using `getBoundingClientRect()`.
- Controls are at least 44px high below 1024px.
- Tabbing through the page shows a ring on every stop, in reading order.
- With reduced motion on, everything is visible and still.
- With forced colors emulated, every surface has an edge and every selected item
  stands out.

## Gates

A change to the site needs these to pass. Run commands from the repository root.

| Gate | Command |
| --- | --- |
| Design system | `pnpm --dir apps/web exec vitest --run app/styles/design-system.test.ts` |
| Types | `pnpm --dir apps/web typecheck` |
| Web tests | `pnpm --dir apps/web test` |
| Lint | `pnpm lint`. Never run a bare `biome check --write` |
| Docs and banned phrases | `node scripts/check-docs.mjs`, after `pnpm build` |
| Retired product names | `test/security-dependencies/brand-migration.test.ts`, part of `pnpm test`. It reads every tracked text file, so do not inline base64 data |
| SEO dates | Commit the content first, run `pnpm --dir apps/web seo:lastmod`, then commit `app/seo/lastmod.generated.json` |
| Everything | `pnpm ci:validate` |

## Changing a token

1. Change it in `tokens.css`, with its contrast in the comment.
2. For a color, change `COLOR` in `lib/design-tokens.ts`.
3. Change the pinned value in `design-system.test.ts`. For a new color, raise the
   role count and add its pair to the contrast list.
4. Change the tables here and in [`guidelines.md`](./guidelines.md), the public
   copy at `apps/web/public/brand/identity/guidelines.md`, the brand guide page
   beside it and `apps/web/public/brand/assets.json`. Then rebuild the kit as
   described in [`README.md`](./README.md#updating-the-kit).

Before adding a token, check whether an existing role already means the same
thing. It usually does.
