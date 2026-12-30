# Where the words in this film come from

b4app at 82882a70. Paths are under `Sources/WorkspaceUI` unless they say otherwise. Shared parts are drawn in
`marketing/film/src/films/app`.

- The window: three columns, a 240 pt list, a 52 pt top row: `Chrome/WindowColumns.swift:25`, `Chrome/MacShell.swift:388`, `Chrome/TopRow.swift:41`. The thread has no title over it on the Mac.
- "Search" with ⌘ K: `Palette/CommandCenter.swift:36`, `Palette/PaletteModel.swift:576`.
- "New thread", ⌘N and the view options button: `Sidebar/SidebarActions.swift:7`.
- "Need you", "Working", "Finished" and their counts: `Sidebar/SidebarTiles.swift:4`, `Sidebar/SidebarLayout.swift:10`.
- The order of cards and rows, and that a thread is Finished until it is read: `Sidebar/SidebarLayout.swift`. Sizes: `Sidebar/SidebarMetrics.swift:148`. Movement: `Sidebar/SidebarMotion.swift:9`.
- The marks: `Theme/ThreadMark.swift`, `Theme/MarkFigure.swift`. The other glyphs are our own drawings of what stands there.
- The card: a Codex command request. "Wants to run a command." is what the app says when there is no reason (`Sidebar/CardContent.swift:177`); "in" and the folder: `Sidebar/CardContent.swift:180`, `Sidebar/SidebarCard.swift:142`.
- "Allow once", "Deny", "Hide" and the spinner in the pressed answer: `Sidebar/CardContent.swift:78`, `Sidebar/SidebarCard.swift:429` and `:712`. Allow once is offered on a card only for a Codex or Claude Code command that shows whole.
- The open thread's "2 steps · 14s": `ThreadCard/TurnLineRow.swift:6`, `DenseTranscript.swift:83`.

The window is cropped at the right and the bottom, not made narrower. Thread titles, projects and the
"B4 support agent" name are examples.

Shown: the counts following the threads, and an answer given while another thread stays open.
