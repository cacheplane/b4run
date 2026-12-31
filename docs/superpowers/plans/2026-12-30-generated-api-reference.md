# Generated API reference implementation plan

> **For agentic workers:** Use superpowers:executing-plans or superpowers:subagent-driven-development to implement this plan task by task. Track each step below.

**Goal** — Replace the handwritten API reference with a searchable, generated reference in the existing B4.run docs shell. Guides link directly to symbols without tabs.

**Architecture** — Extract public declarations into a checked-in, version-independent snapshot. Use shared read-only projections for Next pages, discovery, Markdown and CLI topics. Keep the migration private to the branch until all consumers pass together.

**Tech stack** — pnpm, Turbo, TypeScript 6 compiler API, API Extractor, TSDoc, Next App Router, React, Vitest and Playwright.

[Design and acceptance criteria](../specs/2026-12-30-generated-api-reference-design.md)

## Working agreements

Run from the repository root. Paths below use W = `apps/web`, D = `apps/web/app/components/docs`, A = `apps/web/app/components/docs/api`, G = `apps/web/scripts/api-reference`. Proposed files are explicitly marked new. Keep tests under W/app for the web Vitest include pattern. Use `git add` with the named paths for each commit. Keep tasks 5–10 together for the website cutover. Intermediate commits may depend on later consumer migrations and must not be deployed individually.

- [ ] Install with `pnpm install --frozen-lockfile`. Read W/AGENTS.md and the installed Next guides under W/node_modules/next/dist/docs/01-app for dynamic segments, static params, metadata and route handlers before editing Next code.
- [ ] Run `pnpm build`, then `node scripts/check-docs.mjs`. Save baseline counts for API URLs, fragments, topic files, Web build time and search size. Record unrelated failures separately.
- [ ] Consult Threadplane under `~/repos/angular-agent-framework/apps/website` during development only. Compare scripts/api-reference/{registry,generate,source,docs}.ts, src/lib/api-reference-model.ts and src/components/docs/api/{ApiIndexView,ApiSymbolView,ApiNavigation}.tsx. Do not import its application, generated data or guide modes.

## 1. Freeze compatibility before changing pages

**Files** — new G/capture-legacy.mts, W/content/api/legacy.json, A/legacy-coverage.test.ts. Read D/legacy-anchors.ts, D/api-reference-pages.ts, D/api-reference.ts, W/content/docs/api.mdx and W/content/docs/api/*.mdx.

- [ ] Assert that every existing page and rendered fragment has exactly one disposition. Start with `expect(legacy["/docs/api/sdk"]["agent-and-agentconfig"]).toBeDefined()`. Run `pnpm --dir apps/web test app/components/docs/api/legacy-coverage.test.ts --maxWorkers=2` and expect the missing fixture failure.
- [ ] Capture rendered IDs and headings from the baseline built pages, including explicit spans and existing redirects. Cross-check against the frozen list in scripts/check-docs.mjs and incoming repo links. Record source href, fragment, destination, associated claim IDs and keep/move/replace disposition. Include headings with duplicate slug suffixes. Keep the baseline immutable in subsequent regeneration.
- [ ] Run `pnpm --dir apps/web exec tsx scripts/api-reference/capture-legacy.mts` once. Review the map against all 17 pages. Add negative cases for duplicate IDs, removed IDs and loops. Rerun the test and expect parity. Commit `test(web): capture existing API link and content contracts`.

## 2. Prove extraction and lock the route model

**Files** — W/package.json, pnpm-lock.yaml, new G/{registry,compile,extract}.mts, W/lib/api/model.ts, A/{registry,extract}.test.ts and G/fixtures/. Reuse scripts/lib/docs-api-inventory.mjs.

- [ ] Test classification, route round trips and three real cases first. Use SDK agent generics, a verified re-export in a public subpath and an Angular public entry. Include a private fixture. Run `pnpm --dir apps/web test app/components/docs/api/registry.test.ts app/components/docs/api/extract.test.ts --maxWorkers=2`. Expect missing modules.
- [ ] Pin tested web dev dependencies for @microsoft/api-extractor, @microsoft/tsdoc and an aliased TS6 matching core. Keep web TypeScript 7. Use a single compiler family within each program. Pass staged declaration files across compiler boundaries instead of sharing incompatible AST objects. Verify a fresh install and record selected versions in the lockfile.
- [ ] Build entries from this exact policy predicate. Compare against manifest addresses and retain exclusions with reasons.

```ts
const entries = ARTIFACT_REGISTRY.filter(
  a => a.kind === "import" && a.surfaceKind === "typescript-runtime" && a.coverage !== "internal",
)
```

- [ ] Implement the design's UTF-8 segment encoder, stable IDs and route lookup. Assert these cases plus collisions, underscore escaping, nested paths, malformed encodings and unknown URLs.

```ts
expect(symbolHref("@b4run/sdk", "agent")).toBe("/docs/api/sdk/agent")
expect(symbolHref("@b4run/sdk/testing", "scenarios")).toBe("/docs/api/sdk/~/testing/scenarios")
expect(resolveApi(["sdk", ".."])).toBeNull()
```

- [ ] Resolve source barrels from package configs and reviewed special mappings. Emit declarations into a temporary tree mirroring package resolution with workspace source paths, including Angular secondary paths. Check diagnostics before Extractor runs. Reuse compiler state for compatible entrypoints and clean up in finally. Never evaluate barrel code.
- [ ] Run the focused tests again in a clean worktree before any package builds there. Require valid imports and locations for all three cases without dist. Stop to resolve compiler or packaging discrepancies before scaling. Commit `feat(web): resolve and extract public API entrypoints`.

## 3. Generate the complete snapshot

**Files** — new G/{docs,links,generate}.mts, W/scripts/generate-api-docs.mts, W/generated/api/{index.json,symbols/}, A/generation.test.ts. Extend W/lib/api/model.ts and W/package.json.

- [ ] Write fixtures covering overload order, declaration merges, aliases, type-only exports, nested members, deprecations, defaults, code examples, unsafe links, internal comments and ambiguous cross-references. Run `pnpm --dir apps/web test app/components/docs/api/generation.test.ts --maxWorkers=2` and confirm absent normalization fails.
- [ ] Extract token spans and documentation by declaration identity, then resolve references in a second pass. Use public export spellings for imports and alternate links. Support values, types, interfaces, classes, constructors, enums, namespaces, constants and default exports. Store only public docs and repository-relative source paths. Escape markup and reject unsafe URL schemes.
- [ ] Emit schema-versioned index entries containing stable ID, kind, href, summary, import path, detail file and provenance. Store details separately. Validate every detail and reference against the index. Fail on empty unexpected entrypoints, missing exports, unsupported public declarations, duplicate files or unexplained inventory differences. Print original locations for diagnostics.
- [ ] Wire `api:generate` to `tsx scripts/generate-api-docs.mts` and `api:check` to the same command with `--check`. Compare sorted expected paths and bytes in memory before replacing output. In a temporary fixture mutate one export, delete a detail and add an orphan. Expect check mode to fail in each case without modifying files. Confirm a failed extraction leaves the last valid output intact.
- [ ] Run `pnpm --dir apps/web api:generate` twice, then `pnpm --dir apps/web api:check` and the focused tests. Compare hashes across runs, measure time and `du -sh apps/web/generated/api`. Review coverage totals per package and counts of omissions against independent inventory. Exclude only machine JSON from formatting if needed. Commit `feat(web): generate deterministic API records for public exports`.

## 4. Preserve authored knowledge and build shared projections

**Files** — new W/content/api/supplements.json, W/lib/api/{read,markdown}.mjs, matching .d.mts declarations, A/projections.test.ts. Use D/api-reference.ts and packages/core/src/typegen/render-route-types.ts.

- [ ] Assert each legacy section has a live target and each required claim has a rendered owner and valid evidence. Include SDK defaults, CLI errors, runtime boundaries and generated-route types. Run `pnpm --dir apps/web test app/components/docs/api/projections.test.ts --maxWorkers=2` for red.
- [ ] Migrate by batches. Start with sdk, cli, core and generated-routes. Continue with testing, evals, permissions, workspace and sandbox. Finish with ag-ui, langchain, langgraph, memory, memory-pgvector, sqlite-storage and postgres-storage. Check each batch against the frozen map. Keep unique examples, lifecycle notes, errors, installation, caveats and guide links. Reference behavior claims by ID and include their validated text in the snapshot. Remove duplicate declaration prose.
- [ ] Generate the synthetic route example from the existing typegen fixture. Project package data, artifact boundaries, shortcuts, catalog labels, stable headings, redirects and supplements through the same model. Never execute user Markdown. Include migrated examples in docs validation.
- [ ] Provide `readPage(href)`, `pageMarkdown(href)` and `topicMarkdown(href)` in plain Node modules accepting a trusted snapshot root. Resolve filenames through the manifest. Topic mode folds all child declarations into the owning landing page once. Use no Next imports or build-only dependencies. Rerun tests and `pnpm --dir apps/web api:generate`. Commit `feat(docs): preserve behavior contracts and project API Markdown`.

## 5. Render pages and preserve older links

**Files** — W/app/docs/api/{layout,page}.tsx, new W/app/docs/api/[...parts]/page.tsx, new A/{ApiPage,ApiIndex,ApiSymbol,ApiCode}.tsx and A/routes.test.tsx. Adapt D/{DocsPage,DocsBreadcrumb,LegacyAnchorRedirect}.tsx, D/{nav,legacy-anchors}.ts, A/{ApiPageNav,ApiCatalog}.tsx and W/app/styles/api-reference.css.

- [ ] Add server render tests for index, SDK, SDK/testing, agent, AgentConfig, generated routes and unknown paths. Run `pnpm --dir apps/web test app/components/docs/api/routes.test.tsx --maxWorkers=2`. Confirm the new routes are absent.
- [ ] Replace the index wrapper and all 16 static child wrappers with the index and API catch-all. Generate params from manifest paths, await params, use exact lookup and call notFound for unknown entries. Keep parent docs catch-all working. Reuse DocsPage chrome and metadata plumbing, supplying generated breadcrumbs and explicit page data. Limit previous/next to the existing relevant landing order.
- [ ] Implement cards, artifact catalog, grouped listings and symbol detail using existing tokens, code panels, heading IDs, copy actions and outline conventions. Resolve version badges at build from package manifests. Use the checked legacy map for anchors and ordinary fallback links. Avoid duplicate hidden IDs and redirect loops. Render static content before hydration.
- [ ] Test linked parameter types, source path, overloads, empty sections, type imports, behavior claims and no-script moved links. Rerun route tests. Commit `feat(web): render generated reference pages and legacy anchors`.

## 6. Integrate navigation, search and guide links

**Files** — new A/{ApiNavigation,ApiFilters}.tsx and A/navigation.test.tsx. Edit D/{DocsSidebar,MobileDocsNav,DocsNoScriptNav,DocsSearch}.tsx, D/{search-index,docs-search-results}.ts, W/app/search-index.json/route.ts, W/content/docs/agents.mdx and other guides with legacy links.

- [ ] Test active expansion, filtered entrypoint groups, empty/reset, keyboard focus, qualified duplicate names and returning to guides. Run `pnpm --dir apps/web test app/components/docs/api/navigation.test.tsx app/components/docs/search-index.test.ts --maxWorkers=2` and verify missing generated results.
- [ ] Reuse the App/Framework audience switch and mobile menu. Add a Guides link and API tree only on API routes. Use compact listings, lazy-load other packages' symbol lists and reuse index data. Implement package/symbol selection, case-insensitive name and path search, audience/kind filters, reset and live counts. Keep global search accessible by keyboard. Index qualified imports and member anchors, deduplicating landing hits.
- [ ] Link `agent()` and `AgentConfig` directly from the Agents guide and migrate existing guide references with known destinations. Assert no guide tabs or contextual indexes. Rerun tests. Commit `feat(web): connect API navigation and search to guides`.

## 7. Switch machine-readable and offline consumers

**Files** — D/{doc-sources,page-actions}.ts, W/app/api/markdown/[...slug]/route.ts, W/lib/llms-markdown.mjs, W/app/{llms.txt,llms-full.txt}/route.ts and sibling route tests. Edit packages/cli/scripts/generate-docs.mjs, packages/cli/test/docs-bundle.test.ts, turbo.json and scripts/check-build-cache-config.mjs.

- [ ] Write failures for a subpath containing ~, an invalid path, copied signature, LLM package coverage and CLI topic parity. Run `pnpm --dir apps/web test app/api/markdown app/llms --maxWorkers=2` and `pnpm test packages/cli/test/docs-bundle.test.ts --maxWorkers=2`.
- [ ] Dispatch registered API URLs before MDX lookup in each consumer. Allow the reserved segment only by exact API lookup. Retain all ordinary MDX traversal protections. Keep the short LLM index concise and fold topics once in full output. Keep ALL_DOCS_PAGES order and offline filenames, generate CLI API topics from topicMarkdown and ordinary topics from the current converter. Ensure only the intended Markdown ships. Add a patch changeset for @b4run/cli if shipped content changes.
- [ ] Add snapshot, shared reader/renderer and navigation dependencies to CLI build inputs and dry-run assertions. Rerun `pnpm check:build-cache`, `pnpm build` once task 8 metadata is present, then both focused tests. Inspect packages/cli/docs/api/sdk.md for linked types and behavior. Commit `feat(cli): retain offline API topics from generated records`.

## 8. Publish discovery metadata

**Files** — W/app/seo/{registry,resolve,structured-data,lastmod}.ts, W/scripts/{generate-seo-lastmod,audit-built-seo}.mjs, W/app/sitemap.ts, W/app/og/docs/{docs-image.tsx,[...slug]/route.tsx}, W/next.config.ts and associated tests.

- [ ] Add failures for missing/extra routes, wrong canonical, breadcrumbs, social title, stale source digest and changed-member propagation. Run `pnpm --dir apps/web test app/seo app/sitemap.test.ts app/og/docs --maxWorkers=2`.
- [ ] Combine registered landing records with generated subpath and symbol metadata exactly once. Replace API MDX source assumptions. Derive route digests from the relevant rendered record, visible child summaries, supplements and link targets. Use tracked snapshot sources for Git dates. Preserve unchanged records and exclude release-only version badges. Provide a compact social card lookup without shipping the complete corpus. Ensure output tracing includes data needed by runtime Markdown and OG handlers.
- [ ] After committing content, run `pnpm --dir apps/web seo:lastmod` then `pnpm --dir apps/web seo:lastmod:routes`. Rerun focused tests and complete task 7 build checks. Commit `feat(web): register generated API routes for discovery` and the regenerated manifest. Repeat regeneration after final content retirement.

## 9. Replace MDX validation and retire old sources

**Files** — scripts/check-docs.mjs, scripts/lib/docs-api-inventory.mjs, D/{api-reference-inventory,api-reference,nav}.test.ts, D/legacy-anchors.test.tsx, A/api-presentation.test.tsx, W/content/docs/api.mdx and W/content/docs/api/*.mdx. Inspect packages/cli/test/api-reference-compatibility.test.ts.

- [ ] Port mutation tests before deleting checks. Corrupt a public name, owner, authority fingerprint, runtime label, shortcut, old anchor, wrapper target and generated-route field in isolated fixtures. Expect each to fail for its own reason. Run `pnpm --dir apps/web test app/components/docs/api-reference-inventory.test.ts --maxWorkers=2`.
- [ ] Replace exact MDX table, heading order and wrapper AST assertions for API routes with validated manifest coverage, rendered catalog/section evidence, legacy ID set parity, correct route resolution and Markdown parity. Keep the independent source oracle, behavior evidence, package guard checks, unrelated guide checks and diagnostic modes intact. Update all consumers of deleted MDX paths found with `git grep -n 'docs/api.mdx\|docs/api/.*\.mdx'`.
- [ ] Delete the 17 obsolete reference sources and unused presentation helpers only after section review and parity. Run `node scripts/check-docs.mjs`, the inventory test, `pnpm test packages/cli/test/api-reference-compatibility.test.ts --maxWorkers=2` and `pnpm --dir apps/web test app/components/docs --maxWorkers=2`. Expect no lost contracts. Commit `refactor(docs): retire manual API pages after coverage migration`. Refresh lastmod and commit the resulting changes.

## 10. Gate builds and verify the complete journey

**Files** — W/{package.json,turbo.json}, W/scripts/vercel-ignore-build.sh, W/app/vercel-ignore-build.test.ts, scripts/check-build-cache-config.mjs, new W/e2e/api-reference.spec.ts, CONTRIBUTORS.md. Edit .github/workflows/ci.yml only if the source lane does not run the freshness check through build.

- [ ] Test cache invalidation and browser behavior first. Run `pnpm --dir apps/web test app/vercel-ignore-build.test.ts --maxWorkers=2`. Make a generator dependency change in a fixture and expect preview selection and web build hashing to detect it.
- [ ] Run api:check before next build. Include all source, manifest, compiler config, shared script, evidence and fixture inputs in the web Turbo task and preview paths. Preserve existing production holds and factory exclusions. Ensure cached builds cannot bypass stale-data detection. Document generation, failure diagnosis, content review, lastmod and recovery commands.
- [ ] Build from a clean install. Run `pnpm build` again for cache reuse. Change a public comment in a disposable checkout and expect the old snapshot to fail. Regenerate and verify the affected pages change. Repeat for a removed export. Check release-only version changes update badges without rewriting the snapshot.
- [ ] Run `pnpm --dir apps/web test:browser api-reference.spec.ts` against the built site using W/e2e/playwright.config.ts. Test index → SDK → agent → AgentConfig, guide → agent, search, filters, back navigation, copy, no-script legacy links, unknown URLs, source links, focus, menus and horizontal overflow at 320, 390 and 1360 pixels. Check built client chunks exclude extractor, compiler and full detail records. Compare timings and sizes with baseline.
- [ ] Run `pnpm --dir apps/web seo:audit-built`, `pnpm --dir apps/web api:check`, `pnpm ci:validate`, `node scripts/check-changesets.mjs` and `git diff --check`. Inspect packed CLI Markdown. Run the separate Linux rehearsal after build and confirm applicable CI-only lanes per AGENTS.md before merge. Commit `test(web): enforce API freshness and browser journeys`.
- [ ] Release only after every generated destination and frozen fragment resolves, behavior evidence passes and all consumers agree. If rollout fails, revert the consumer switch, manifest and source retirement together to the extraction-only checkpoint. Keep the previous site available until verification succeeds.
