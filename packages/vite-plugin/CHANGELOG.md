# @b4run/vite-plugin

## 0.15.21

### Patch Changes

- Updated dependencies [f18a394]
- Updated dependencies [b737dcc]
- Updated dependencies [f18a394]
  - @b4run/core@0.15.21

## 0.15.20

### Patch Changes

- @b4run/core@0.15.20

## 0.15.19

### Patch Changes

- @b4run/core@0.15.19

## 0.15.18

### Patch Changes

- @b4run/core@0.15.18

## 0.15.17

### Patch Changes

- @b4run/core@0.15.17

## 0.15.16

### Patch Changes

- @b4run/core@0.15.16

## 0.15.15

### Patch Changes

- Updated dependencies [991ac0c]
  - @b4run/core@0.15.15

## 0.15.14

### Patch Changes

- @b4run/core@0.15.14

## 0.15.13

### Patch Changes

- @b4run/core@0.15.13

## 0.15.12

### Patch Changes

- @b4run/core@0.15.12

## 0.15.11

### Patch Changes

- @b4run/core@0.15.11

## 0.15.10

### Patch Changes

- @b4run/core@0.15.10

## 0.15.9

### Patch Changes

- Updated dependencies [9e18dc8]
- Updated dependencies [9e18dc8]
- Updated dependencies [9e18dc8]
- Updated dependencies [9e18dc8]
- Updated dependencies [1bc3f4f]
- Updated dependencies [38ae88b]
- Updated dependencies [0877015]
- Updated dependencies [28e2847]
  - @b4run/core@0.15.9

## 0.15.8

### Patch Changes

- @b4run/core@0.15.8

## 0.15.7

### Patch Changes

- @b4run/core@0.15.7

## 0.15.6

### Patch Changes

- @b4run/core@0.15.6

## 0.15.5

### Patch Changes

- @b4run/core@0.15.5

## 0.15.4

### Patch Changes

- @b4run/core@0.15.4

## 0.15.3

### Patch Changes

- @b4run/core@0.15.3

## 0.15.2

### Patch Changes

- 877b58f: Require patched Zod 4 releases in package, scaffold and example dependencies.
  Refresh body-parser and Undici resolutions and constrain private integration
  paths to patched Zod and MSAL versions, with downstream schema, authentication
  and CopilotKit compatibility coverage.
- Updated dependencies [877b58f]
  - @b4run/core@0.15.2

## 0.15.1

### Patch Changes

- Updated dependencies [d5b7efd]
  - @b4run/core@0.15.1

## 0.15.0

### Patch Changes

- 4054f36: Update the Inspector to Next.js 16.4.1, the CLI's development dependencies to Hono ^4.13.11 and its Node adapter ^2.1.3, and Vite tooling to 6.4.4. These updates include upstream fixes for Next.js cache/image-processing vulnerabilities and static-path access-control issues in Hono and Vite. The documentation site, web examples, and generated navlog applications use the same patched Next.js version.

  These CLI test dependencies do not impose new runtime minimums on existing applications. Refresh and audit application lockfiles separately to consume patched upstream dependencies.

- Updated dependencies [3777065]
  - @b4run/core@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies [d0bb6a1]
- Updated dependencies [c8b0675]
- Updated dependencies [1180d4c]
- Updated dependencies [52b19ec]
- Updated dependencies [2c33a3f]
- Updated dependencies [61e5922]
- Updated dependencies [b25fc3b]
- Updated dependencies [b61e133]
- Updated dependencies [00b85cf]
- Updated dependencies [fc59949]
- Updated dependencies [bcfc8b8]
- Updated dependencies [91726d5]
- Updated dependencies [18bc4fd]
- Updated dependencies [bbc7871]
- Updated dependencies [b1ae324]
  - @b4run/core@0.14.0

## 0.13.1

### Patch Changes

- Updated dependencies [f9350c4]
- Updated dependencies [a683816]
- Updated dependencies [17f16ea]
- Updated dependencies [3b1be6e]
  - @b4run/core@0.13.1

## 0.13.0

### Patch Changes

- Updated dependencies [0d06d72]
  - @b4run/core@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [ef4c901]
- Updated dependencies [7f81d24]
  - @b4run/core@0.12.0

## 0.11.2

### Patch Changes

- @b4run/core@0.11.2

## 0.11.1

### Patch Changes

- @b4run/core@0.11.1

## 0.11.0

### Patch Changes

- Updated dependencies [a30db23]
- Updated dependencies [54aa602]
  - @b4run/core@0.11.0

## 0.10.0

### Patch Changes

- @b4run/core@0.10.0

## 0.9.0

### Patch Changes

- 9927409: Derive tool schemas with the app's own `tsconfig.json` and fail loudly on unresolved input types. The tool program `extractToolSchemasForRoute` / `extractToolTypesForRoute` build now reads the nearest `tsconfig.json` above the app root (honoring `extends`, `paths`, and `baseUrl`; an explicit `tsconfig` option is also accepted), so an input type imported through a path alias no longer resolves to `any` and derives its real schema. When a declared input type still resolves to `any`/`unknown`, or an import it depends on does not resolve, extraction throws `UnresolvedToolInputTypeError` naming the tool file, the type, and the tsconfig used; `b4 typegen` and `b4 verify` surface it as a failure instead of writing `{ properties: {} }`. Tools that take no input (`{}`, `Record<string, never>`, no parameter) keep working.
- Updated dependencies [9927409]
  - @b4run/core@0.9.0

## 0.8.36

### Patch Changes

- Updated dependencies [6d16bb1]
  - @b4run/core@0.8.36

## 0.8.35

### Patch Changes

- Updated dependencies [814f4f9]
- Updated dependencies [80aa142]
- Updated dependencies [12726b4]
- Updated dependencies [0aa4d42]
- Updated dependencies [765e6e1]
- Updated dependencies [acfc786]
- Updated dependencies [10a6cbb]
  - @b4run/core@0.8.35

## 0.8.34

### Patch Changes

- @b4run/core@0.8.34

## 0.8.33

### Patch Changes

- @b4run/core@0.8.33

## 0.8.32

### Patch Changes

- Updated dependencies [0003db2]
  - @b4run/core@0.8.32

## 0.8.31

### Patch Changes

- @b4run/core@0.8.31

## 0.8.30

### Patch Changes

- Updated dependencies [18c7b61]
- Updated dependencies [6039fd2]
  - @b4run/core@0.8.30

## 0.8.29

### Patch Changes

- @b4run/core@0.8.29

## 0.8.28

### Patch Changes

- @b4run/core@0.8.28

## 0.8.27

### Patch Changes

- @b4run/core@0.8.27

## 0.8.26

### Patch Changes

- Updated dependencies [c7fd197]
  - @dawn-ai/core@0.8.26

## 0.8.25

### Patch Changes

- @dawn-ai/core@0.8.25

## 0.8.24

### Patch Changes

- @dawn-ai/core@0.8.24

## 0.8.23

### Patch Changes

- 7e62bb1: Refresh the GitHub and npm documentation surfaces, add package discovery
  metadata, and introduce reproducible product-loop media. No runtime API changed.
- Updated dependencies [7e62bb1]
  - @dawn-ai/core@0.8.23

## 0.8.22

### Patch Changes

- bedad77: Documentation only: every public export of this package now has an API reference
  page on dawnai.org, and the package README leads with a concise entrypoint. No
  runtime behavior changed.
- d42774e: **Breaking:** scenario files must default export `scenarios("<route>")` from
  `@dawn-ai/sdk/testing`. A plain default-exported array now throws
  `RunScenarioLoadError` at load; wrap the array in `scenarios("/route")` to
  migrate.

  Add route-scoped fluent `dawn test` scenarios with generated application-tool
  types, invocation-local in-process tool mocks, and declarative mock call
  assertions.

- Updated dependencies [a530e70]
- Updated dependencies [8398c90]
- Updated dependencies [3c68800]
- Updated dependencies [908d690]
- Updated dependencies [d42774e]
  - @dawn-ai/core@0.8.22

## 0.8.21

### Patch Changes

- Updated dependencies [c2c19da]
- Updated dependencies [c2c19da]
- Updated dependencies [c2c19da]
  - @dawn-ai/core@0.8.21

## 0.8.20

### Patch Changes

- @dawn-ai/core@0.8.20

## 0.8.19

### Patch Changes

- Updated dependencies [9dde7c6]
  - @dawn-ai/core@0.8.19

## 0.8.18

### Patch Changes

- Updated dependencies [c6b08a9]
  - @dawn-ai/core@0.8.18

## 0.8.17

### Patch Changes

- 1a9ae7b: Support TypeScript 7 workspaces and generated apps, and move Dawn's Next.js applications
  to Next 16.3's experimental CLI type checker with `experimental.useTypeScriptCli`.

  Consolidate tool analysis in Core behind one compiler boundary and program, with shared
  projections for declarations, JSON Schema, and Vite Zod metadata. Core internally pins
  the exact TypeScript 6 compatibility wrapper and implementation until the native compiler
  API can be revisited for TypeScript 7.1. Generated JSON schemas now preserve mapped-type
  optionality and use a compiler-neutral fallback for collection intersections.

  Generate collision-safe Vite metadata bindings and remove the unsupported `extractJsDoc`
  and `extractParameterType` exports. Their removal is an intentional breaking change.

  Add permanent packed-consumer and exact-version post-publish verification for the
  TypeScript tooling packages.

- Updated dependencies [713797f]
- Updated dependencies [7f4bce6]
- Updated dependencies [1a9ae7b]
  - @dawn-ai/core@0.8.17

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
- Updated dependencies [d845720]
- Updated dependencies [2da55fa]
  - @dawn-ai/core@0.8.16

## 0.8.15

### Patch Changes

- Updated dependencies [029a2cf]
  - @dawn-ai/core@0.8.15

## 0.8.14

### Patch Changes

- Updated dependencies [937be0f]
- Updated dependencies [83e5153]
  - @dawn-ai/core@0.8.14

## 0.8.13

### Patch Changes

- Updated dependencies [18df470]
  - @dawn-ai/core@0.8.13

## 0.8.12

### Patch Changes

- Updated dependencies [e413b05]
  - @dawn-ai/core@0.8.12

## 0.8.11

### Patch Changes

- @dawn-ai/core@0.8.11

## 0.8.10

### Patch Changes

- @dawn-ai/core@0.8.10

## 0.8.9

### Patch Changes

- Updated dependencies [d3d94af]
- Updated dependencies [1dd2147]
  - @dawn-ai/core@0.8.9

## 0.8.8

### Patch Changes

- Updated dependencies [dd02f56]
- Updated dependencies [5ccae68]
  - @dawn-ai/core@0.8.8

## 0.8.7

### Patch Changes

- Updated dependencies [6a683c8]
  - @dawn-ai/core@0.8.7

## 0.8.6

### Patch Changes

- Updated dependencies [4ede7b8]
- Updated dependencies [1d51b75]
  - @dawn-ai/core@0.8.6

## 0.8.5

### Patch Changes

- Updated dependencies [f195096]
  - @dawn-ai/core@0.8.5

## 0.8.4

### Patch Changes

- Updated dependencies [4e3e020]
  - @dawn-ai/core@0.8.4

## 0.8.3

### Patch Changes

- Updated dependencies [2744a5c]
- Updated dependencies [7339ded]
  - @dawn-ai/core@0.8.3

## 0.8.2

### Patch Changes

- @dawn-ai/core@0.8.2

## 0.8.1

### Patch Changes

- Updated dependencies [89b2a73]
  - @dawn-ai/core@0.8.1

## 0.8.0

### Patch Changes

- README refresh for GTM: SEO keyword pass, a Star/Docs/Discussions CTA band on the root and developer-facing package READMEs, doc links repointed to the live dawnai.org site, and READMEs added for previously-blank packages (`workspace`, `permissions`, `sqlite-storage`, `testing`, `evals`).
- Version realignment: all public Dawn packages now share a single version (`0.8.0`) and release together going forward.

## 0.7.0

### Patch Changes

- Updated dependencies [a38ff61]
  - @dawn-ai/core@0.7.0

## 0.6.0

### Patch Changes

- @dawn-ai/core@0.6.0

## 0.5.0

### Patch Changes

- @dawn-ai/core@0.5.0

## 0.4.0

### Patch Changes

- @dawn-ai/core@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies [55b69f0]
- Updated dependencies [2e3bc8d]
- Updated dependencies [8133553]
- Updated dependencies [027b1cc]
- Updated dependencies [d4efa2a]
  - @dawn-ai/core@0.3.0

## 0.2.0

### Minor Changes

- ad17e85: Upgrade `@langchain/core` (0.3 → 1.x), `@langchain/langgraph` (0.2 → 1.x), `@langchain/openai` (0.3 → 1.x), and `zod` (3 → 4). Removes the dual-zod-version cast workaround in `tool-converter.ts`; `DynamicStructuredTool` now accepts Standard Schema directly. Downstream consumers must align on the new peer ranges (`@langchain/core >=1.1.0`).

### Patch Changes

- 82dd52f: Correct package README links and CLI/runtime examples, export the SDK reasoning type, and fix `dawn build` agent deployment entry generation.
- Updated dependencies [17fa4aa]
- Updated dependencies [82dd52f]
- Updated dependencies [8e02fe1]
- Updated dependencies [cfc3e8c]
- Updated dependencies [dd242ac]
- Updated dependencies [c777569]
- Updated dependencies [34e615b]
- Updated dependencies [2ba0773]
- Updated dependencies [affeb46]
- Updated dependencies [12ee95f]
  - @dawn-ai/core@0.2.0

## 0.1.8

### Patch Changes

- @dawn-ai/core@0.1.8

## 0.1.7

### Patch Changes

- @dawn-ai/core@0.1.7

## 0.1.6

### Patch Changes

- @dawn-ai/core@0.1.6

## 0.1.5

### Patch Changes

- @dawn-ai/core@0.1.5

## 0.1.4

### Patch Changes

- @dawn-ai/core@0.1.4

## 0.1.3

### Patch Changes

- @dawn-ai/core@0.1.3

## 0.1.2

### Patch Changes

- @dawn-ai/core@0.1.2

## 0.0.3

### Patch Changes

- Updated dependencies [fbe7770]
  - @dawn-ai/core@0.1.0

## 0.0.2

### Patch Changes

- 5c18b2d: Fix workspace:\* protocol leaking into published package dependencies.
- Updated dependencies [5c18b2d]
  - @dawn-ai/core@0.0.2

## 0.0.1

### Patch Changes

- 0f32260: Normalize the public Dawn packages for publishing, including release metadata,
  packed artifact validation, and packaged template assets for `@dawn-ai/devkit`.

  Make `create-dawn-app` standalone by default so external scaffolds use release
  channel package specifiers, while keeping explicit internal monorepo scaffolding
  behind a guarded `--mode internal` path.

- Updated dependencies [0f32260]
  - @dawn-ai/core@0.0.1
