# Where the words in this film come from

b4app at 82882a70. Paths are under `Sources/WorkspaceUI` unless they say otherwise. Shared parts are drawn in
`marketing/film/src/films/app`.

- Settings, its five pages and the "+": `WorkspaceModel.swift:31`, `SettingsView.swift:105` to `:158`.
- The cards, "Checking…" and the notes under them: `ConnectionCardView.swift:7`, `:75`, `:144`, `:212`. The page checks Codex, then Claude Code, when it opens, and does not check a B4 connection: `ConnectionsView.swift:62`.
- The icon at each card's right is the finished mark when connected: `Theme/LLAStatusIcon.swift:4`.
- "/support-bot#agent" is the agent's id as a B4 server names it.
- The window: three columns, a 240 pt list, a 52 pt top row: `Chrome/WindowColumns.swift:25`, `Chrome/MacShell.swift:388`, `Chrome/TopRow.swift:41`. The thread has no title over it on the Mac.
- "Search" with ⌘ K: `Palette/CommandCenter.swift:36`, `Palette/PaletteModel.swift:576`.
- "New thread", ⌘N and the view options button: `Sidebar/SidebarActions.swift:7`.
- "Need you", "Working", "Finished" and their counts: `Sidebar/SidebarTiles.swift:4`, `Sidebar/SidebarLayout.swift:10`.
- The order of cards and rows, and that a thread is Finished until it is read: `Sidebar/SidebarLayout.swift`. Sizes: `Sidebar/SidebarMetrics.swift:148`. Movement: `Sidebar/SidebarMotion.swift:9`.
- The marks: `Theme/ThreadMark.swift`, `Theme/MarkFigure.swift`. The other glyphs are our own drawings of what stands there.
- The panel beside a row, its status, words and footer: `Sidebar/PopoverContent.swift:76` to `:125`, `Sidebar/SidebarPopover.swift:45`, `Sidebar/SidebarPeek.swift:57`. A row does not name its agent; this panel does, by the connection's own name (`Sidebar/WorkspaceModel+Sidebar.swift:59`).
- The open thread's "2 steps · 14s": `ThreadCard/TurnLineRow.swift:6`, `DenseTranscript.swift:83`.

The app shows each runtime's own mark on its card and icons beside the settings pages. The film
leaves both out. The phone's cut crops the settings to the cards' left side. `sam@example.com` is
an example.

The window is cropped at the right and the bottom, not made narrower. Thread titles, projects and the
"B4 support agent" name are examples.

Shown: three connections, and a conversation from each in one list. Codex and Claude Code run from
the copies installed on the Mac (docs, `app/index.mdx`); a B4 connection points at an agent's server.
Never say that the B4 agent is a runtime already on the Mac.
