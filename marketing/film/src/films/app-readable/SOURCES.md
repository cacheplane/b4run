# Where the words in this film come from

b4app at 82882a70. Paths are under `Sources/WorkspaceUI` unless they say otherwise. Shared parts are drawn in
`marketing/film/src/films/app`.

- A Claude Code thread with the list hidden: `Chrome/MacShell.swift:388`. "Search threads, environments, and commands": `Palette/PaletteModel.swift:574`; "Search" where that does not fit: `:576`.
- The card over the field, "Working", the command under it and its clock: `ThreadCard/WorkCard.swift:472` and `:568` to `:627`, `ThreadCard/ThreadCardView.swift:315`, `ThreadCard/TurnLineRow.swift:119`. It says the command again under an opened step, as the app does.
- "Bash: npm test", "Input" and "Output": `StepRowView.swift:236` and `:244`, `:269`. The input is the call's JSON as the app prints it, with a space before the colon: `ToolEvidence.swift:70`.
- "Message", "Default model", "Permissions" (its shield alone where there is little room): `ComposerView.swift:328`, `NewThread/ComposerChoices.swift:38`, `FieldFit.swift:36`.
- Stop stands where Send does while a turn runs and the field is empty: `FieldButton.swift`.
- "1 step · 9s": `DenseTranscript.swift:83`, `ThreadCard/TurnLineRow.swift:6`.

The question, the command's output and the answer are written for the film; the output is in the form
Vitest prints. The wide cut is at the app's least width, 740 pt, and shorter than its least height. The
phone's cut is narrower than the Mac app goes, so that its words can be read. In both, the opened card is
taller than the app would let it be in so short a window, where it would scroll.

Shown: one Claude Code turn. Never extend it to a B4 agent's steps, which show no input or output.
