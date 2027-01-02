# @b4run/langgraph

## 0.15.21

### Patch Changes

- Updated dependencies [b737dcc]
- Updated dependencies [1bad7b4]
- Updated dependencies [f18a394]
- Updated dependencies [b737dcc]
- Updated dependencies [f18a394]
  - @b4run/sdk@0.15.21

## 0.15.20

### Patch Changes

- Updated dependencies [582cc54]
  - @b4run/sdk@0.15.20

## 0.15.19

### Patch Changes

- @b4run/sdk@0.15.19

## 0.15.18

### Patch Changes

- @b4run/sdk@0.15.18

## 0.15.17

### Patch Changes

- @b4run/sdk@0.15.17

## 0.15.16

### Patch Changes

- Updated dependencies [e0b4f0e]
  - @b4run/sdk@0.15.16

## 0.15.15

### Patch Changes

- Updated dependencies [991ac0c]
- Updated dependencies [e0ee8f8]
  - @b4run/sdk@0.15.15

## 0.15.14

### Patch Changes

- @b4run/sdk@0.15.14

## 0.15.13

### Patch Changes

- @b4run/sdk@0.15.13

## 0.15.12

### Patch Changes

- @b4run/sdk@0.15.12

## 0.15.11

### Patch Changes

- @b4run/sdk@0.15.11

## 0.15.10

### Patch Changes

- Updated dependencies [6746ae4]
  - @b4run/sdk@0.15.10

## 0.15.9

### Patch Changes

- 3200c51: Make ordinary Stop cooperative for native graph runs: finish the active superstep and synchronous checkpoint writes, retain thread and request ownership until settlement, and prevent fresh input from replaying pending old actions. Keep hard aborts separate, preserve natural completion and independent errors, and report an observed Stop consistently through Agent Protocol and AG-UI. Opaque route contexts receive an optional separate stop signal; tool work and nested calls remain part of their awaited parent step.
- 9e18dc8: Stage bounded, exact-Run active input with atomic checkpoint/application receipts, and nonexecuting reconciliation of stopped native checkpoints before a fresh turn. Preserve current contributor authorization, accepted permission identity, source provenance, and uncertain effects across native restore and retained reads.

  Add internal adapter binding and cooperative native Stop with required checkpoint settlement for the staged runtime. Shared HTTP/native handler activation remains behind the coordinated runtime cutover.

  Persist native task paths for deterministic checkpoint replay, and retain effect uncertainty when hard abort settles at its invocation boundary.

  Validate singleton and batched native permission sources in both canonical storage backends, preserving exact accepted identity and opaque sibling payloads. Automatic shutdown and deadlines preserve already committed permission waits while recording hard-abort uncertainty.

- 0877015: Keep the published LangChain runtime dependencies on compatible versions so standalone installs can use the supported minimum of `@langchain/core` and load the CLI.

  Preserve raw graph resume when the application and the adapter load different copies of LangGraph.

- Updated dependencies [9e18dc8]
- Updated dependencies [e500428]
- Updated dependencies [3200c51]
- Updated dependencies [9e18dc8]
- Updated dependencies [9e18dc8]
- Updated dependencies [9e18dc8]
- Updated dependencies [9e18dc8]
- Updated dependencies [2362a3b]
- Updated dependencies [9e18dc8]
- Updated dependencies [9e18dc8]
- Updated dependencies [101bce1]
- Updated dependencies [9e18dc8]
- Updated dependencies [1bc3f4f]
- Updated dependencies [306856d]
- Updated dependencies [521c8ba]
- Updated dependencies [28e2847]
- Updated dependencies [63b2e05]
  - @b4run/sdk@0.15.9

## 0.15.8

### Patch Changes

- Updated dependencies [c8e0583]
  - @b4run/sdk@0.15.8

## 0.15.7

### Patch Changes

- @b4run/sdk@0.15.7

## 0.15.6

### Patch Changes

- Updated dependencies [09a33c0]
  - @b4run/sdk@0.15.6

## 0.15.5

### Patch Changes

- Updated dependencies [9e8e99e]
  - @b4run/sdk@0.15.5

## 0.15.4

### Patch Changes

- 80020c0: Allow compatible LangChain peer versions for the optional UI helper so npm can
  install it alongside the other B4 packages without a peer resolution conflict.
- Updated dependencies [dec5fef]
  - @b4run/sdk@0.15.4

## 0.15.3

### Patch Changes

- b8abb0f: Add Node-only `@b4run/langgraph/ui` helpers for live tool-step events and settled
  ToolMessage checkpoint metadata, with plain LangGraph and Python bridge recipes.
  - @b4run/sdk@0.15.3

## 0.15.2

### Patch Changes

- Updated dependencies [877b58f]
  - @b4run/sdk@0.15.2

## 0.15.1

### Patch Changes

- @b4run/sdk@0.15.1

## 0.15.0

### Patch Changes

- Updated dependencies [6e1ab4a]
- Updated dependencies [319eec9]
  - @b4run/sdk@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies [e6cfa3d]
- Updated dependencies [29acd56]
- Updated dependencies [1180d4c]
- Updated dependencies [52b19ec]
- Updated dependencies [2c33a3f]
- Updated dependencies [ed43d4f]
- Updated dependencies [5caad96]
- Updated dependencies [61e5922]
- Updated dependencies [b25fc3b]
- Updated dependencies [b61e133]
- Updated dependencies [fd0c456]
- Updated dependencies [00b85cf]
- Updated dependencies [03fb4e6]
- Updated dependencies [bcfc8b8]
- Updated dependencies [936b7bf]
- Updated dependencies [936b7bf]
- Updated dependencies [91726d5]
- Updated dependencies [bbd4a0c]
- Updated dependencies [9547137]
- Updated dependencies [18bc4fd]
- Updated dependencies [bbc7871]
  - @b4run/sdk@0.14.0

## 0.13.1

### Patch Changes

- Updated dependencies [f9350c4]
- Updated dependencies [a683816]
- Updated dependencies [17f16ea]
- Updated dependencies [3b1be6e]
- Updated dependencies [c7282f4]
  - @b4run/sdk@0.13.1

## 0.13.0

### Patch Changes

- Updated dependencies [79c5f63]
- Updated dependencies [fcf6d83]
  - @b4run/sdk@0.13.0

## 0.12.0

### Patch Changes

- @b4run/sdk@0.12.0

## 0.11.2

### Patch Changes

- @b4run/sdk@0.11.2

## 0.11.1

### Patch Changes

- Updated dependencies [c282336]
  - @b4run/sdk@0.11.1

## 0.11.0

### Patch Changes

- @b4run/sdk@0.11.0

## 0.10.0

### Patch Changes

- @b4run/sdk@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [7c9627f]
- Updated dependencies [6a59e00]
  - @b4run/sdk@0.9.0

## 0.8.36

### Patch Changes

- @b4run/sdk@0.8.36

## 0.8.35

### Patch Changes

- Updated dependencies [814f4f9]
- Updated dependencies [c9a4d87]
- Updated dependencies [80aa142]
  - @b4run/sdk@0.8.35

## 0.8.34

### Patch Changes

- @b4run/sdk@0.8.34

## 0.8.33

### Patch Changes

- @b4run/sdk@0.8.33

## 0.8.32

### Patch Changes

- Updated dependencies [0003db2]
- Updated dependencies [9e3c42e]
- Updated dependencies [0003db2]
  - @b4run/sdk@0.8.32

## 0.8.31

### Patch Changes

- @b4run/sdk@0.8.31

## 0.8.30

### Patch Changes

- Updated dependencies [80a98ad]
  - @b4run/sdk@0.8.30

## 0.8.29

### Patch Changes

- Updated dependencies [481489e]
  - @b4run/sdk@0.8.29

## 0.8.28

### Patch Changes

- Updated dependencies [39ceb2e]
  - @b4run/sdk@0.8.28

## 0.8.27

### Patch Changes

- Updated dependencies [b05b96d]
  - @b4run/sdk@0.8.27

## 0.8.26

### Patch Changes

- @dawn-ai/sdk@0.8.26

## 0.8.25

### Patch Changes

- @dawn-ai/sdk@0.8.25

## 0.8.24

### Patch Changes

- @dawn-ai/sdk@0.8.24

## 0.8.23

### Patch Changes

- 7e62bb1: Refresh the GitHub and npm documentation surfaces, add package discovery
  metadata, and introduce reproducible product-loop media. No runtime API changed.
- Updated dependencies [7e62bb1]
  - @dawn-ai/sdk@0.8.23

## 0.8.22

### Patch Changes

- bedad77: Documentation only: every public export of this package now has an API reference
  page on dawnai.org, and the package README leads with a concise entrypoint. No
  runtime behavior changed.
- Updated dependencies [a530e70]
- Updated dependencies [3c68800]
- Updated dependencies [f317dd7]
- Updated dependencies [3c68800]
- Updated dependencies [d42774e]
- Updated dependencies [984c3ad]
- Updated dependencies [496b54c]
- Updated dependencies [67030fa]
- Updated dependencies [730b136]
  - @dawn-ai/sdk@0.8.22

## 0.8.21

### Patch Changes

- Updated dependencies [c2c19da]
- Updated dependencies [c2c19da]
  - @dawn-ai/sdk@0.8.21

## 0.8.20

### Patch Changes

- @dawn-ai/sdk@0.8.20

## 0.8.19

### Patch Changes

- @dawn-ai/sdk@0.8.19

## 0.8.18

### Patch Changes

- Updated dependencies [c6b08a9]
  - @dawn-ai/sdk@0.8.18

## 0.8.17

### Patch Changes

- Updated dependencies [713797f]
  - @dawn-ai/sdk@0.8.17

## 0.8.16

### Patch Changes

- 2da55fa: Require Node 24 (the active LTS) everywhere. npm 10 — bundled with Node 22 —
  cannot install Dawn's scaffold dependency graph (its resolver crashes), while
  Node 24's bundled npm ≥ 11 installs it correctly and ships `node:sqlite`
  unflagged. All packages now declare `engines.node >= 24`, `create-dawn-ai-app`
  refuses to scaffold on older Node with an actionable message, `dawn verify`'s
  runtime preflight enforces the same floor, and the `dawn build` node target
  uses a `node:24-slim` base. Scaffolded apps also no longer declare
  `@dawn-ai/core` as a direct dependency — nothing in a generated app imports it
  (it arrives transitively via the CLI and SDK).
- Updated dependencies [2da55fa]
  - @dawn-ai/sdk@0.8.16

## 0.8.15

### Patch Changes

- @dawn-ai/sdk@0.8.15

## 0.8.14

### Patch Changes

- @dawn-ai/sdk@0.8.14

## 0.8.13

### Patch Changes

- Updated dependencies [5bbd6e3]
- Updated dependencies [628d1c3]
- Updated dependencies [18df470]
  - @dawn-ai/sdk@0.8.13

## 0.8.12

### Patch Changes

- @dawn-ai/sdk@0.8.12

## 0.8.11

### Patch Changes

- @dawn-ai/sdk@0.8.11

## 0.8.10

### Patch Changes

- @dawn-ai/sdk@0.8.10

## 0.8.9

### Patch Changes

- Updated dependencies [d3d94af]
  - @dawn-ai/sdk@0.8.9

## 0.8.8

### Patch Changes

- @dawn-ai/sdk@0.8.8

## 0.8.7

### Patch Changes

- @dawn-ai/sdk@0.8.7

## 0.8.6

### Patch Changes

- Updated dependencies [1d51b75]
  - @dawn-ai/sdk@0.8.6

## 0.8.5

### Patch Changes

- @dawn-ai/sdk@0.8.5

## 0.8.4

### Patch Changes

- @dawn-ai/sdk@0.8.4

## 0.8.3

### Patch Changes

- Updated dependencies [2744a5c]
- Updated dependencies [7339ded]
  - @dawn-ai/sdk@0.8.3

## 0.8.2

### Patch Changes

- @dawn-ai/sdk@0.8.2

## 0.8.1

### Patch Changes

- @dawn-ai/sdk@0.8.1

## 0.8.0

### Patch Changes

- README refresh for GTM: SEO keyword pass, a Star/Docs/Discussions CTA band on the root and developer-facing package READMEs, doc links repointed to the live dawnai.org site, and READMEs added for previously-blank packages (`workspace`, `permissions`, `sqlite-storage`, `testing`, `evals`).
- Version realignment: all public Dawn packages now share a single version (`0.8.0`) and release together going forward.

## 0.7.0

### Patch Changes

- Updated dependencies [a38ff61]
  - @dawn-ai/sdk@0.7.0

## 0.6.0

### Patch Changes

- @dawn-ai/sdk@0.6.0

## 0.5.0

### Patch Changes

- @dawn-ai/sdk@0.5.0

## 0.4.0

### Patch Changes

- @dawn-ai/sdk@0.4.0

## 0.3.0

### Patch Changes

- @dawn-ai/sdk@0.3.0

## 0.2.0

### Patch Changes

- 82dd52f: Correct package README links and CLI/runtime examples, export the SDK reasoning type, and fix `dawn build` agent deployment entry generation.
- Updated dependencies [82dd52f]
- Updated dependencies [1005b3a]
- Updated dependencies [e8462db]
  - @dawn-ai/sdk@0.2.0

## 0.1.8

### Patch Changes

- Updated dependencies [8c63c1a]
  - @dawn-ai/sdk@0.1.8

## 0.1.7

### Patch Changes

- Updated dependencies [db635b1]
- Updated dependencies [db635b1]
- Updated dependencies [db635b1]
  - @dawn-ai/sdk@0.1.7

## 0.1.6

### Patch Changes

- @dawn-ai/sdk@0.1.6

## 0.1.5

### Patch Changes

- @dawn-ai/sdk@0.1.5

## 0.1.4

### Patch Changes

- @dawn-ai/sdk@0.1.4

## 0.1.3

### Patch Changes

- @dawn-ai/sdk@0.1.3

## 0.1.2

### Patch Changes

- @dawn-ai/sdk@0.1.2

## 0.0.2

### Patch Changes

- 5c18b2d: Fix workspace:\* protocol leaking into published package dependencies.
- Updated dependencies [5c18b2d]
  - @dawn-ai/sdk@0.0.2

## 0.0.1

### Patch Changes

- 0f32260: Normalize the public Dawn packages for publishing, including release metadata,
  packed artifact validation, and packaged template assets for `@dawn-ai/devkit`.

  Make `create-dawn-app` standalone by default so external scaffolds use release
  channel package specifiers, while keeping explicit internal monorepo scaffolding
  behind a guarded `--mode internal` path.

- Updated dependencies [0f32260]
  - @dawn-ai/sdk@0.0.1
