# Sources: app-previewed

Paths are in the app's repository, under `Sources/`, unless they say otherwise.

| Drawn | Checked against |
| --- | --- |
| "Back up this project", the path, the paragraph, Back, Done, Start sync… | `WorkspaceUI/ProjectSyncView.swift`, `setup` and the sheet's foot |
| "Also request automatic private LangSmith previews" and the words under it, off and on | `WorkspaceUI/ProjectSyncView.swift`, `setup` |
| Project card and "Saved · Generation 2 · Last preview · …" | `WorkspaceUI/ProjectSyncView.swift`, `row` and `ProjectSyncSummary.state` |
| Generation 2 | `Coordinator/HubSync/ProjectWatcher.swift`: Start sync saves the first snapshot, and the edit the second |
| queued, building, submitting, ready | `ProjectJournal.swift`, `previewStates` |
| The card changes by itself | `WorkspaceUI/ProjectSyncView.swift`: the open sheet refreshes every five seconds |
| Private, ready, for edits to listed agent entry points under the operator's grant | `Preview/README.md` (app repository root) |
| "Publishing stays manual" | `WorkspaceUI/ProjectSyncView.swift`, `setup`; `Preview/README.md` |

Left out: the setup page's second paragraph (local `.env` files stay on the Mac), the two Mac
approvals after Start sync…, the first snapshot's own state, and the IDs and digests. Builds take
minutes, not seconds. The LangSmith panel is a picture of the deployment, not a LangSmith screen.
The app has no Publish button, so none is drawn: the dashed place is the film's own note.
