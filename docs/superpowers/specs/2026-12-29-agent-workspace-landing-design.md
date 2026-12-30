# Agent Workspace landing page (`/app`) design

Give Agent Workspace its own landing page at `/app`, on the structure of the framework page (`/framework`,
`docs/superpowers/specs/2026-12-29-framework-landing-design.md`): a headline
that declares what the thing is, marks under the hero, one section per
capability with a film and a real screenshot, a quick start, then how it works,
ownership, questions, articles and a closing download.

The home page (`/`) is unchanged but for where its download buttons go. There is no
separate download page: `/app/download` is removed, without a redirect. Every
"Agent Workspace" and "Download" link on the site goes to `/app`, and the lime buttons
on `/app` are the download itself (the latest zip, or the pre-releases on test.b4.run).

## Owner decisions (2026-12-29)

- **Reader:** a developer who already runs Codex and Claude Code, often several
  at once, and has lost track of them. They miss approval prompts, cannot tell
  which run finished, and dig through terminals to read what happened. B4
  project sync comes second.
- **Headline:** declares what the app is. "Dropbox for agents" moves to the
  subtitle.
- **Films:** one short Remotion film per capability, as on the framework page,
  plus real screenshots of the app.
- Review before any PR. The two small framework page edits (clients order, no
  models note) ride in the same PR.

## Page, top to bottom

1. **Hero.** h1 "One Mac app for all your agents." Subtitle: "Dropbox for
   agents. Follow Codex, Claude Code and your B4 agents in one window, and
   answer the ones waiting on you." One lime button, "Download for Mac", and a
   "Read the docs" link. Meta line: free, source on GitHub, Apple silicon and
   macOS 26 or later. Hero film beside it on wide screens, below on phones.
2. **Marks.** Under the hero, one row per kind: agents (Codex, Claude Code,
   B4), sign-in (passkey, Apple), install (direct download, Homebrew), previews
   (LangSmith). Reuse marks already in `public/logos`; anything without a file
   is shown as a name. No new marks are fetched.
3. **Capabilities.** Heading "Every agent, one window." Seven cards, each with
   copy, a docs link and one media slot with a no-JS switch: Film (default), In
   the app (real screenshot, where one exists), Try it (the existing
   interactive demo, where one exists).
   - **Together.** Codex, Claude Code and B4 agents in one sidebar. Each uses
     the runtime and login already on the Mac.
   - **Attended.** The sidebar counts threads waiting, working and finished.
     Approve a command from its card. Try it: the existing approval demo.
   - **Readable.** A turn shows each tool call with what it was asked and what
     came back, then the answer. Stop a run from the thread.
   - **Organized.** Conversations are titled from the first message. Rename,
     pin, archive, and search titles from the command palette.
   - **Saved.** Project sync saves a B4 project as you edit; each snapshot can
     be restored as a copy. Try it: the existing sync demo.
   - **Previewed.** Where the hub operator allows it, an approved edit becomes
     a private LangSmith deployment. Publishing stays manual.
4. **Quick start.** Download (button, and the Homebrew commands to copy), sign
   in with a passkey or Apple, connect Codex or Claude Code, send a first
   read-only request (the prompt from the first-conversation doc, copyable).
5. **Build your own.** "An agent is a folder." The existing narrated film
   (save, sync, preview, run) with its chapter and sound controls, and a link
   to `/framework`.
6. **How it works.** "Your Mac does the work": Mac runs agents, hub stores and
   relays, the iPhone app shows and answers. The phone
   also has a capability card with screenshots, and no film.
7. **Yours.** What stays on the Mac, what syncs, the separate accounts.
8. **Questions** (five), **articles**, **closing download**.

## Films

Seven clips, 10 to 14 s, 30 fps, wide 1600x1000 and tall 1000x1250, at most
600 kB each, unbranded, no sound, published to `apps/web/public/media/app/` as
`app-<id>-{wide,tall}.{mp4,png}` with ids `hero`, `together`, `attended`,
`readable`, `organized`, `saved`, `previewed`. Film names in `marketing/film`
are `app-<id>`. Every screen drawn must match the real app (`~/repos/b4app`
sources) in layout, labels and behaviour.

## Constraints

- Identity as in `docs/brand/website-design-system.md`. One lime button per
  view; the header Download is the ink button on this page.
- Every claim follows `apps/web/content/docs/app/*.mdx` and the app source.
  The app repo is public and has no license file, so the page says "source on
  GitHub", not "open source", until one is added.
- The iPhone app is written about in the present tense, as on the App Store (owner's
  decision, 2026-12-29). The words carry no link until `APP_STORE_URL` in
  `site-links.ts` is set, and there is no badge. Its card, "Everywhere.", shows real
  iPhone screenshots in place of a film.
- The demos and the narrated film are the home page's components, imported and
  styled from this page's own folder, `apps/web/app/components/app-landing/`.
- Tests: page structure, exits with declared ids, truth pins on copy, clip
  availability, layout e2e at 320, 375, 768, 1024, 1440.

## Left to the builder

Card order within the rules above, exact copy within the facts, how much of the
framework page's components are shared or parametrised, and section spacing.
