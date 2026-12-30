# Sources: app-saved

Paths are in the app's repository, under `Sources/`, unless they say otherwise.

| Drawn | Checked against |
| --- | --- |
| Project folder and its files | `Preview/example/project` (app repository root); AGENTS.md is among the synced project instructions. Finder is drawn plain: the app puts no badges on files |
| `index.ts`: `agent({ model, systemPrompt })` | This repository's narrated film, `src/Editor.tsx` |
| "Project sync", Refresh, introduction, "Find a backup by project ID", Browse backups, Done, Choose folder… | `WorkspaceUI/ProjectSyncView.swift` |
| Project card: `~` folder, History…, Pause…, state line | `WorkspaceUI/ProjectSyncView.swift`, `row` and `ProjectSyncSummary.state` |
| "Waiting for a stable project.", "Sending the source snapshot.", "The Hub has this snapshot." | `Coordinator/HubSync/ProjectWatcher.swift`, `watch` and `upload` |
| Generation goes from 12 to 13 | `ProjectWatcher.upload`: a new tree is `generation + 1` |
| Snapshot cards, "Private preview · disabled", Restore… | `WorkspaceUI/ProjectHistoryView.swift` |
| Restore form: its paragraph, Save in, Choose…, Change…, New folder, Restore copy… | `WorkspaceUI/ProjectHistoryView.swift`, `restoreForm` |
| `b4-restore-12` | `WorkspaceUI/ProjectSyncSession.swift`, `review` |
| "Restored 14 files to", the path, "The copy is unsynced…" | `WorkspaceUI/ProjectHistoryView.swift` |

Left out: the project's ID and digests, the "Which Mac can save?" card above the snapshots, the
folder chooser, and the Mac approval between Restore copy… and the result. Waits are shortened.
The keys, the lime and the last two panels are the film's own: they compare the files on disk and
are no window of the app. The names, dates and sizes are examples.
