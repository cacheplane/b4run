# Sources: app-organized

Paths are in the app's repository, under `Sources/`, unless they say otherwise.

| Drawn | Checked against |
| --- | --- |
| New thread, tiles, rows, marks, their sizes | `WorkspaceUI/Sidebar/SidebarMetrics.swift`, `SidebarTiles.swift`, `SidebarRow.swift`, `WorkspaceUI/Theme/ThreadMark.swift` |
| Order: finished, working, then the rest | `WorkspaceUI/Sidebar/SidebarLayout.swift` |
| Name, "Coordinator connected" | `WorkspaceUI/ProfileMenu.swift`, `linkStatusText` |
| "Search" with ⌘ K in a narrow column | `WorkspaceUI/Palette/CommandCenter.swift`, `CommandCenterButton` |
| "Let's get started", "Message Codex", folder, provider, model | `WorkspaceUI/NewThread/NewThreadView.swift`, `ComposerChoices.swift`, `ComposerChoicesRow.swift` |
| "Message" in an open thread's field | `WorkspaceUI/ComposerView.swift`, `placeholder` (macOS) |
| The title is the first line of the first message | `WorkspaceProtocol/ThreadTitle.swift` |
| Rename…, Pin, Mark as Unread, Archive, Delete… and when each is offered | `ThreadRowActions.swift`; `WorkspaceModel+Sidebar.swift` |
| "Rename thread", its message, Cancel, Rename | `ThreadRowActions.swift` |
| A pinned thread goes first in its group; no pin is drawn | `WorkspaceProtocol/Attention.swift`; `SidebarRow.swift` |
| An archived thread leaves the list and the counts | `WorkspaceUI/Sidebar/SidebarLayout.swift` |
| Palette: field, rows, "Working", "Archived", Use as message, foot | `PaletteView.swift`, `PaletteModel.swift`, `FuzzyMatch.swift` |

The renamed thread is not the pinned one: it is alone in its group, where a pin changes nothing
to see. An older thread is pinned instead, and moves up.

Left out: the Permissions choice under the new thread's field and the pickers in the thread's
field, for want of room, and provider logos. The keys and the lime (on what has just changed, and
on a menu's or the palette's choice, which the app draws in grey or the system's colour) are the
film's own. The names are examples.
