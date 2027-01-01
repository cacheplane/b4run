# Code-fixer installation blueprint

The authoritative [installation guide](../../apps/web/content/blueprints/agents/code-fixer.md)
is served through `b4 add code-fixer` and [the public Markdown route](https://b4.run/blueprints/code-fixer.md).
The command prints instructions for a coding agent to apply; it does not install
packages or run the application itself.

The guide installs ordinary B4 application files from source commit
`f18a394f0a95431d4e0d60563fd177f7c6c5f8c2` with published B4 **0.15.19** packages.
See the [0.15.19 qualification record](../../docs/superpowers/runbooks/2027-01-01-code-fixer-0.15.19-qualification.md)
for the source, release, and acceptance evidence. Qualification uses scripted model
responses. The record says which checks used real Docker workspaces and which
packages they ran on. It does not claim live-model repair quality.

For development in this monorepo, use the [server README](./server/README.md).
The example remains a normal app; the blueprint is its installation guide.
