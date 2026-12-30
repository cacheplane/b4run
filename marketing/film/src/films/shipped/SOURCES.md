# Where the shipped film comes from

- The terminal: every line `npx b4 build` printed for a copy of
  `apps/web/app/components/framework/fixtures/support-bot`, 2026-12-29, with `@b4run/cli` in its
  dependencies (without it, the build adds a warning). The lines are written in
  `packages/cli/src/commands/build.ts`.
- The files: five of `BUILD_FILES` in `apps/web/app/components/framework/file-lists.ts`, which that
  folder's tests check against the build. All five were on disk after the run.
- `workspace.json` is printed, and on the page's list, but not in the film's. For this app it
  holds `null`.
