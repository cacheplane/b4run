# b4.run brand guidelines

B4 Family v2. December 28, 2026. Replaces Paper Relay v1 (September 12, 2026).

White page, near-black ink, one lime accent. One typeface for reading and one for
code. Large quiet panels, hairlines, pill buttons, and nothing decorative. The
site should look like it was made by the same hand as its sister sites, and
should be easy to read for an hour.

These guidelines cover identity, interface patterns and copy. Values are quoted
from the code that implements them: `apps/web/app/styles/tokens.css`. If this
page and that file disagree, the file is right and this page has a bug. How to
build with the system is in
[website-design-system.md](./website-design-system.md).

## The idea

**Dropbox for agents.** Your agents live in a folder. Start Project sync, and
Agent Workspace saves snapshots of that folder and lets another of your Macs
restore a copy. It also syncs the conversations you have in the app.

b4.run is one brand with two products:

| Product | What it is | Lead line |
| --- | --- | --- |
| Agent Workspace | The Mac app for running Codex, Claude Code and B4 agents in one place, and the iPhone app for following them. | Dropbox for agents. |
| B4.run, the framework | A TypeScript framework on LangGraph.js. Tools, planning, memory, skills, subagents and evals live in the agent's folder. | Ridiculous speed. Readable code. |

"An agent is a folder" joins the two. It explains the framework to a developer,
and it explains why an app that syncs a folder can sync an agent. Use it as a
section heading or a supporting line under either product.

Lead with Agent Workspace on the home page and on the repository social card,
which is the home page's link-preview card at GitHub's size. Lead with the
framework line on `/framework`, in the README and in the demo video. Do not put
both lead lines on one surface.

Dropbox is a trademark of Dropbox, Inc. The tagline is a comparison, in words
only. Never use their logo, colors or product names beside it, and never
suggest a partnership. A page that shows the tagline also says "Dropbox is a
trademark of Dropbox, Inc. B4.run is not affiliated with Dropbox." On the site
the footer does this.

### Names

- `b4.run` in lowercase is the logo. Say "bee-four dot run".
- **B4.run** in prose, for the brand and the framework.
- **Agent Workspace** for the app. Not "b4app", "the B4 app" or "B4 Desktop".
- Package names, commands and paths keep their exact spelling: `@b4run/sdk`,
  `create-b4-app`, `b4 dev`.

## The family

LiveLoveApp is the studio. Threadplane, hashbrown and b4.run are products from
the same studio. They share geometry and type. Each keeps its own mark and
accent.

| Site | Role | Accent |
| --- | --- | --- |
| b4.run | Agent Workspace and the agent framework | Lime `#B4CE37` |
| Threadplane | Agent UI | Yellow `#FFAF00` |
| hashbrown | Generative UI and in-browser agents | Gold `#F9BB54` |

Shared: Hanken Grotesk and JetBrains Mono, weight 600 headings with tight
tracking, a white page, hairline rules, pill buttons, the 4px grid, and corners
that get smaller as they nest.

Not shared: marks, accents, tinted surfaces and product voice. Never put a
sister site's accent on a b4.run surface, and never build a combined logo. When
the products appear together, show each logo on a neutral panel. The footer
carries the attribution: "Built by LiveLoveApp".

## Logo

The artwork is unchanged from the D2.2 masters: a big round dot, a raised stem on
the 4, and open counters. It is custom vector geometry, not a font. Never typeset
it.

| Placement | Master |
| --- | --- |
| White, surface, tint or lime | [`wordmark-ink.svg`](../../apps/web/public/brand/identity/logos/wordmark-ink.svg) |
| Ink or a dark code panel | [`wordmark-white.svg`](../../apps/web/public/brand/identity/logos/wordmark-white.svg) |
| Small or square spaces, light | [`compact-ink.svg`](../../apps/web/public/brand/identity/logos/compact-ink.svg) |
| Small or square spaces, dark | [`compact-white.svg`](../../apps/web/public/brand/identity/logos/compact-white.svg) |
| Favicon, app icon | The size-specific exports in [`icons/`](../../apps/web/public/brand/identity/icons/) |

The ink masters are drawn in `#111111`. The page ink is `#0D0D0D`. The
difference is not visible, so the files stay as they are and their URLs stay
stable. The app icon keeps its `#17181B` field for the same reason.

**Clear space.** Keep one dot diameter free around the wordmark. The dot is 34
units wide in artwork that measures 512 by 105 units, in a 522 by 115 viewBox. At
160px wide that is about 10.4px on each side. The padding inside the SVG is
smaller than this. For the compact mark, keep a third of its height free.

**Minimum size.** Start at 160px wide for the wordmark and 24px high for the
compact mark. 120px and 16px are the floor, and only after you have looked at the
result in place.

Do:

- Use ink on light and white on dark.
- Use an ink mark on a lime field for an avatar.
- Leave the logo alone on its line, without a tagline attached.

Do not:

- Color the logo lime, or any color but ink or white.
- Stretch, outline, rotate or animate it, or add an effect.
- Move, recolor or replace the dot.
- Place it on a photograph or a busy background.

Older lime and orange exports stay at their URLs so existing links work. They are
not approved for new work.

## Color

There is no dark mode. The only dark surface is the code panel.

### Surfaces and ink

| Token | Value | Role |
| --- | --- | --- |
| `page` | `#FFFFFF` | The page |
| `surface` | `#F7F7F8` | Panels, cards, docs sidebar |
| `surface-raised` | `#ECECEE` | Hover and pressed states, inline code, keycaps |
| `rule` | `#E8E8E8` | Decorative hairlines. Never the edge of a control |
| `rule-strong` | `#8A8A8E` | Input and control borders |
| `ink` | `#0D0D0D` | Text, primary buttons |
| `ink-muted` | `#5D5D5D` | Secondary text. The only gray for text on light |
| `focus` | `#0D0D0D` | Focus ring |

### Accent

| Token | Value | Role |
| --- | --- | --- |
| `relay` | `#B4CE37` | Lime. A fill only |
| `relay-tint` | `#EEF4D0` | The one emphasis surface: active nav, selected, tip |
| `relay-ink` | `#2F3A0C` | Text on the tint |

**Lime is a fill, never text, on light.** It has 1.78:1 contrast on white, so it
cannot carry a word, a link, an icon or a focus ring there. Ink on lime is
10.94:1. On the dark code panel lime may be text.

Lime appears in these places: the download button, the "working" mark in the app,
an avatar field, and accents in a code panel.

**One lime button in a view.** It is the download button in the page's own
content. The Download button in the header is ink on every page, because it is
always in view. The full-screen phone menu covers the page, so its Download
button is lime.

### Dark code panel

| Token | Value | Role |
| --- | --- | --- |
| `panel` | `#0D0D0D` | Code background |
| `panel-strip` | `#161617` | Header and footer strip |
| `panel-ink` | `#ECECEC` | Code text |
| `panel-muted` | `#B8B8BC` | Labels, captions, punctuation |
| `panel-dim` | `#9C9C9C` | Line numbers, comments, inactive tabs |
| `panel-rule` | `#262628` | Rules inside the panel |
| `panel-accent` | `#B4CE37` | Keywords, highlighted line, copied state, focus |
| `panel-removed` | `#F0AE95` | Removed lines, copy errors |

Syntax colors add two values that exist only in the code theme: `#E5CB9B` for
strings and numbers, and `#A8D4E0` for types.

### Status

| Token | Value | Tint | On its tint |
| --- | --- | --- | --- |
| `ok` | `#1F6F3F` | `#E3EFE4` | 5.21:1 |
| `warn` | `#8A5100` | `#FFF1CE` | 5.75:1 |
| `danger` | `#962E1F` | `#FBE8E5` | 6.57:1 |

Status colors report status. They are never decoration, and they always come
with a word.

### Contrast

Computed with the WCAG 2 relative luminance formula. Text needs 4.5:1. Control
borders and focus rings need 3:1.

| Foreground | Background | Ratio |
| --- | --- | --- |
| `ink` | `page` | 19.44:1 |
| `ink` | `surface` | 18.15:1 |
| `ink` | `surface-raised` | 16.47:1 |
| `ink` | `relay-tint` | 17.11:1 |
| `ink` | `relay` | 10.94:1 |
| `ink-muted` | `page` | 6.58:1 |
| `ink-muted` | `surface` | 6.15:1 |
| `ink-muted` | `surface-raised` | 5.58:1 |
| `ink-muted` | `relay-tint` | 5.80:1 |
| `ink-muted` | `relay` | 3.71:1, do not use for text |
| `relay-ink` | `relay-tint` | 10.68:1 |
| `rule-strong` | `page` | 3.44:1, borders only |
| `rule-strong` | `surface` | 3.21:1, borders only |
| `rule-strong` | `surface-raised` | 2.91:1, do not use for a border |
| `relay` | `page` | 1.78:1, fill only |
| `rule` | `page` | 1.23:1, decoration only |
| `panel-ink` | `panel` | 16.45:1 |
| `panel-muted` | `panel` | 9.83:1 |
| `panel-dim` | `panel` | 7.08:1 |
| `panel-accent` | `panel` | 10.94:1 |
| `panel-removed` | `panel` | 10.36:1 |
| `panel-dim` | `panel-strip` | 6.59:1 |

## Typography

**Hanken Grotesk** for everything people read. **JetBrains Mono** for code,
commands, paths and keycaps, and nothing else. Both use the SIL Open Font License.

Weights are 400 for text, 500 for nav and quiet controls, 600 for headings,
buttons and bold. Nothing is heavier than 600.

| Rank | Size | Line height | Tracking | Weight | Use |
| --- | --- | --- | --- | --- | --- |
| `display` | 42 to 64px, `clamp(42px, 5vw, 64px)` | 1.04 | -0.035em | 600 | The hero h1 of a marketing page: home, `/framework`, `/app` |
| `section` | 34 to 48px, `clamp(34px, 4vw, 48px)` | 1.08 | -0.035em | 600 | Marketing h2, and the h1 of a page without a hero, such as the blog index |
| `h1` | 44px, 36px on phones | 1.08 | -0.035em | 600 | The title of a page to read: docs, API, a blog post, privacy |
| `h2` | 30px, 26px on phones | 1.2 | -0.025em | 600 | Every h2 on a page to read |
| `h3` | 22px, 20px on phones | 1.3 | -0.02em | 600 | Cards and panels |
| `lede` | 19px | 1.55 | | 400 | One muted sentence under a heading |
| `body` | 17px | 1.6 | | 400 | Marketing text |
| `body-docs` | 16px | 1.75 | | 400 | Docs and blog text |
| `control` | 15px | 1.4 | | 500, 600 | Nav, buttons, text links |
| `small` | 14px | 1.5 | | 400 | Meta, captions, footer, tables |
| `code` | 13px | 1.65 | | 400 | Code blocks |
| `micro` | 12px | 1.5 | | 400 | Keycaps, code file names. Never a sentence |

A heading is never larger than one that outranks it on the same page, at any
width. On a blog post, "Related posts" and the closing panel use `h2`, so the
title stays the largest.

Headings are sentence case, and may be full sentences with a full stop. Keep
section headings within 22 characters' width and body text within 70. A heading
is followed by a sentence, not preceded by a label.

## Geometry

Everything sits on a 4px grid.

| Item | Value |
| --- | --- |
| Space steps | 4, 8, 12, 16, 20, 24, 32, 36, 40, 48, 56, 64, 80, 96px |
| Container | 1180px including gutters, so 1116px of content on desktop |
| Gutter | 16px, 24px from 768px, 32px from 1024px |
| Section gap | 64px, 96px from 1024px, applied once between sections |
| Header | 64px including its hairline |
| Panel padding | 24px, 40px from 768px, 48px from 1024px |
| Padding of two panels side by side | 24px, 32px from 768px |
| Card padding | 24px. 20px for small tiles in a dense grid |
| Gap between panels, cards or tiles | 16px |
| Docs shell | Up to 1440px: sidebar, article and outline |
| Docs sidebar | 232px, 264px from 1024px |
| Docs outline | 192px, from 1280px |
| Reading column | 760px, with text capped at 70ch |
| Controls | 32, 36 and 44px high. Everything is at least 44px below 1024px |

| Radius | Value | Use |
| --- | --- | --- |
| `panel` | 28px | Large marketing panels |
| `card` | 20px | Cards, callouts, dialogs |
| `frame` | 16px | Code, screenshots, media |
| `menu` | 12px | Menus, the copy chip |
| `control` | 8px | Inputs, nav rows, inline code, keycaps |
| `pill` | 999px | Buttons, chips |

Radius shrinks inward. A frame inside a panel is 16 inside 28. Never nest two
equal radii, or a larger one inside a smaller one.

Depth comes from the surface tint and hairlines. There are no shadows.

## Components

**Buttons** are pills, 44px high, 15px at weight 600.

| Variant | Look | Use |
| --- | --- | --- |
| Primary | Ink fill, white text | The main action |
| Accent | Lime fill, ink text | The download action in a page's content |
| Secondary | Clear, `rule-strong` border | The other action |
| Ghost | Clear, muted text | Search, page tools |

Use at most one filled button in a group.

**Links** in text are ink with a quiet underline that darkens on hover. A
standalone link is ink at weight 600 with a `›` after it. A link that leaves the
site gets a `↗`. Both glyphs are drawn by CSS, never typed. A link that opens a
new tab says so to screen readers.

**Panels** are borderless `surface` with a 28px radius. One panel per view may use
the lime tint. Copy and pictures in a panel share its padding, so their left
edges match.

**Capability cards** put copy beside a real piece of the product and alternate
sides down the page. The heading states what you can do. Paired cards share row
heights, and their links line up at the bottom.

**Rows** are a list with a hairline above each item. Prefer rows to a grid of
cards when the items are mostly words.

**Code panels** are dark, 16px radius, with an optional file-name strip, tabs and
a copy button. There is one implementation for the whole site. Never add
traffic lights to code.

**Tabs and switches** are pills. The selected one has a 1px outline, ink on light
and lime on a code panel. A change of fill alone is too faint to see.

**Callouts** are tinted cards with a 20px radius: neutral for notes, lime tint for
tips, amber and red tints for warnings and danger. Each has a word label. No bar
down the side.

**Chips** are pills for filters. The active one is lime tint at weight 600 and
carries `aria-current`.

**Forms** have a visible label above each field, a `rule-strong` border, an 8px
radius and a 44px height. Errors say what to do next, in words, beside the field.
A placeholder is never the label.

## Interaction

**Navigation.** One sticky header everywhere: Agent Workspace, Framework, Docs,
Blog, search, GitHub and a Download button. From 768px it is a bar. Below that it
is a search button and a full-screen menu. The current section is marked.

**Docs shell.** The page scrolls normally. The sidebar appears at 768px and the
outline at 1280px, and both stick under the header and scroll on their own. Docs
pages run from edge to edge with the header, and have no footer. The sidebar text
lines up with the logo. Code and tables fill the column and text
stays at a readable width.

**Heading links.** In docs and posts, a `#` after each h2 and h3 links to the
section and copies its address. It shows on hover and focus, and always on touch
screens.

**Focus.** Every interactive element shows a 2px ink ring, 2px off its edge. On a
dark panel the ring is lime. Where a frame would clip it, it is drawn just inside
the edge. A region that scrolls sideways takes focus too. Never remove the ring
without a replacement.

**Touch.** Targets are at least 44px below 1024px. Nothing depends on hover.

**Motion.** Color changes take 150ms with
`cubic-bezier(0.22, 1, 0.36, 1)`. At most one thing moves in a view. Nothing
fades up on scroll and no number counts up. With reduced motion on, show the
finished state.

**Breakpoints.** 768, 1024 and 1280px. A component that depends on its own width
uses a container query. Check 320, 375, 768, 1024, 1440 and
1920px. A page never scrolls sideways. Code and wide tables scroll inside
themselves.

## Never

- An eyebrow, kicker or number above a heading.
- Uppercase labels or positive letter-spacing.
- Gradients, shadows, glows, glass, noise or grid-line backgrounds.
- Stat tiles.
- A row of identical cards with an icon on top.
- A dark call-to-action card.
- A colored bar down the left of a block.
- Lime text, lime links or lime icons on a light surface.
- A gray, tint or radius that is not in the tables above.
- Mono type for anything but code, commands, paths and keys.
- Emoji as decoration.

## Voice

Plain and direct. Say what the thing does, then stop. Write short sentences with
specific nouns: approvals, snapshots, evals, LangGraph.js.

- Use "I" where Brian is speaking, and only there. Elsewhere, talk to "you".
- No em dashes. Use a full stop, a comma or a colon.
- No "not X, but Y". Say Y.
- No "unlock", "empower", "seamless", "supercharge", "next-gen" or "AI-powered".
- No exclamation marks and no invented numbers. A number has a source.
- Buttons say what happens: "Download for Mac", "Read the docs".

| Instead of | Write |
| --- | --- |
| Supercharge your agent workflow | See which agents need you |
| Seamless approvals on the go | Approve a command without opening the thread |
| Enterprise-grade agent framework | An agent is a folder |

### Claims

Every product claim must be true of something a reader can check. Describe a
feature as available only once it ships in the release the site launches with.
Otherwise say "coming soon", or leave it out.

These are safe to say about Agent Workspace:

- It runs Codex, Claude Code and B4 agents on your Mac, with the logins you
  already have.
- It shows which agents need you, which are working and which have finished.
- Conversations you have in the app sync through your account.
- Once you start Project sync for a B4 project, it saves snapshots of the source,
  and you can restore one as a copy on this Mac or another of yours.
- It needs a Mac with Apple silicon and macOS 26 or later.

These are not true today. Do not say or imply them:

- It runs agents in the cloud.
- It keeps working with the laptop closed or asleep.
- It shares agents with a team.
- It is end-to-end encrypted.
- The Mac app is on the Mac App Store, or either app is on a public TestFlight.
- Agents run on the iPhone.
- The app is open source. The framework is, under the MIT license.
- Everything stays on your Mac. Conversations go through the hub, and so do
  project files if you start Project sync.
- It keeps every version. Project sync saves snapshots, and quick saves can merge
  into one.
- A phone can open project history or restore a project. Only a Mac can.

**The iPhone app is on the App Store.** The owner decided this wording on 2026-12-29.
Write about the app in the present tense, and do not say "coming soon". Name the App
Store in words. Give a link only once `APP_STORE_URL` in `site-links.ts` is set, and
use no badge. The phone shows synced conversations and sends answers to the Mac.

## Accessibility

- Text has at least 4.5:1 contrast. Borders and focus rings have at least 3:1.
- Color is never the only signal. Links are underlined, status has a word, and
  the current item has weight and `aria-current`.
- One `h1` per page, and headings in order.
- Everything works from the keyboard, in reading order, with a visible ring.
- Images have alternative text, or are hidden from assistive technology when they
  repeat nearby text.
- Text can grow to 200% and the page still works at 320px wide.
- Reduced motion is respected.

## Imagery

Show the real product before anything drawn.

- **The app window** is the main image. On the site it is an HTML and CSS
  rendering of the Mac app, built from its own screenshots and tokens. Keep its
  labels, order and proportions. Show only things the app does. Give it one text
  alternative and hide its insides from assistive technology.
- **Sample content** is plausible and dull: a dev server, a flaky test, a
  migration to approve. No real customer names, no private paths.
- **Code** comes from tested files in the repository, never retyped.
- **Icons** are few, 1.5px line, and drawn for the site. Never publish Apple's SF
  Symbols artwork on the web. Draw an equivalent.
- **Screenshots and recordings** are unretouched. Crop them, do not edit what they
  show.
- **Social images** are 1200 by 630: white, the ink wordmark, one headline in
  Hanken Grotesk at weight 600. The home card also shows Agent Workspace on a
  Mac and an iPhone, and the path an agent's folder takes along its foot: agent
  folder, hub, LangSmith.

## Files

- [Brand guide page](../../apps/web/public/brand/identity/index.html)
- [Usage notes](../../apps/web/public/brand/identity/usage-notes.md), the short version
- [Usage sheet](../../apps/web/public/brand/identity/usage-sheet.png), one page to print
- [Asset manifest](../../apps/web/public/brand/assets.json)
- [Brand kit](../../apps/web/public/brand/b4-run-brand-assets.zip), all of the above with the fonts
