# Home page hub chapter design

Owner decisions, 2026-12-30: a fourth chapter on the home page, below the Mac
app, about the hub. "Focus on self-host it and what it does, and cloud coming
soon"; the cloud line means "today's hosted hub is the free default; a managed
cloud plan for teams is coming".

## Approaches considered

- **Self-host and what it does, with a cloud note (chosen).**
- A trust chapter (what reaches the hub, what stays on the Mac). The page
  already answers this under "Your Mac does the work" and the questions.
- Self-hosting only. Leaves a visitor not knowing what a hub is for.

## The chapter

- **Where:** on `/`, after the Mac app chapter and before "Bring the agents you
  use". Same chapter head and card styles as the other three.
- **Media:** the hub has no screen. One drawn diagram, in the site's own drawn
  style (not a recording, not a film): Mac, hub, iPhone, with what travels
  between them. Static, readable at 320 px, with a text description.
- **Three sections:**
  1. **What it does.** It stores and relays; it never runs agents. It mirrors
     conversations from the Mac to the iPhone, carries the phone's answers and
     edits back to the Mac, sends notifications, and holds Project sync
     snapshots.
  2. **Run your own.** One container image (`ghcr.io/cacheplane/b4hub`) on
     PostgreSQL, with a Docker Compose setup (optional Caddy for TLS) and a
     Helm chart. Sign-up is closed by default: the operator seeds users and
     issues enrollment codes; the Mac joins with `agent-workspace hub join
     <url>` and the iPhone with "Use an enrollment code". Links go to the two
     READMEs in the app repository (`Hub/deploy/compose/README.md`,
     `Hub/chart/b4hub/README.md`), since b4.run has no hub docs page.
  3. **Cloud.** The app signs in to the hub B4 hosts by default, free. A
     managed cloud plan for teams is coming. No price, date, feature list or
     sign-up form: nothing beyond that sentence is decided.

## Constraints

- Every claim comes from `~/repos/b4app` (`README.md` "Hub (optional)",
  `Hub/deploy/compose/README.md`, `Hub/chart/b4hub/README.md`,
  `docs/deployment-architecture.md`). The app repository has no licence: never
  "open source" about the hub or the app.
- The hero's existing line "Self-host your hub · MIT-licensed framework" stays.
- Its own branch and PR; review before the PR.
