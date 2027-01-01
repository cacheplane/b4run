export type { ThreadsStore } from "@b4run/sqlite-storage"
export type { BuildTargetName } from "./build-targets.js"
export { BUILD_TARGET_NAMES, isBuildTargetName } from "./build-targets.js"
export {
  __resetApprovalGrantsForTests,
  approvalGrantMode,
  configureApprovalGrants,
  MissingApprovalGrantMinterError,
  mintGrantForPark,
} from "./capabilities/approval-grants.js"
export { createAgentsMdMarker } from "./capabilities/built-in/agents-md.js"
export { createMemoryMarker } from "./capabilities/built-in/memory.js"
export { createMemoryMdMarker, MAX_MEMORY_BYTES } from "./capabilities/built-in/memory-md.js"
export type { RuntimeTodo } from "./capabilities/built-in/planning.js"
export { createPlanningMarker, MAX_PLAN_BYTES } from "./capabilities/built-in/planning.js"
export { createSkillsMarker } from "./capabilities/built-in/skills.js"
export { createSubagentsMarker } from "./capabilities/built-in/subagents.js"
export { createWorkspaceMarker } from "./capabilities/built-in/workspace.js"
export { BUILT_IN_TOOL_NAMES } from "./capabilities/built-in-tool-names.js"
export type {
  ClientToolCallEnvelope,
  ClientToolDefinition,
  ClientToolResumeValue,
  ClientToolStubOptions,
} from "./capabilities/client-tools.js"
export {
  ABANDONED_CLIENT_TOOL_RESULT,
  CLIENT_TOOL_CALL_TYPE,
  CLIENT_TOOL_PREFIX,
  CLIENT_TOOL_UNAVAILABLE_RESULT,
  clientToolInterruptId,
  createClientToolStub,
  gateClientToolOp,
  isClientToolCallEnvelope,
  MissingClientToolRecorderError,
} from "./capabilities/client-tools.js"
export type { ToolAware, ToolAwareText } from "./capabilities/fit-to-tools.js"
export { fitToTools, textForTools } from "./capabilities/fit-to-tools.js"
export type {
  MemorySupersedeDetail,
  SubagentGateRequest,
} from "./capabilities/permission-gate.js"
export {
  gateMemorySupersede,
  gateSubagentOp,
  gateToolOp,
  wrapToolWithApproval,
  wrapToolWithConstraint,
} from "./capabilities/permission-gate.js"
export type {
  AppliedContribution,
  ApplyResult,
  CapabilityError,
  CapabilityRegistry,
} from "./capabilities/registry.js"
export {
  applyCapabilities,
  createCapabilityRegistry,
} from "./capabilities/registry.js"
export type {
  B4ToolDefinition,
  BrowseFilterLike,
  BrowsePageLike,
  BrowseQueryLike,
  BrowseSortEntryLike,
  BrowseSortFieldLike,
  CapabilityContribution,
  CapabilityMarker,
  CapabilityMarkerContext,
  Embedder,
  MarkerFs,
  MemoryContext,
  MemoryKindLike,
  MemoryRecordLike,
  MemorySourceTypeLike,
  MemoryStatusLike,
  MemoryStoreLike,
  MemoryWritesMode,
  PromptFragment,
  StreamTransformer,
  StreamTransformerInput,
  StreamTransformerOutput,
} from "./capabilities/types.js"
export type { CreateWorkspaceFsOptions } from "./capabilities/workspace-fs.js"
export { createWorkspaceFs } from "./capabilities/workspace-fs.js"
export type { NamespaceListingCheckpointer } from "./checkpointer-namespaces.js"
export { canListNamespaces } from "./checkpointer-namespaces.js"
export type { UnresolvedImport, UnresolvedToolInputTypeDetails } from "./compiler/errors.js"
export { UnresolvedToolInputTypeError } from "./compiler/errors.js"
export type { B4ConfigLoader } from "./config.js"
export {
  __clearB4ConfigCacheForTests,
  agentProtocolDefaultAgentId,
  loadB4Config,
  registerConfigLoader,
  seedB4Config,
} from "./config.js"
export { config } from "./config-helper.js"
export { B4AppError } from "./discovery/b4-app-error.js"
// DELIBERATELY NOT HERE: `discoverRoutes`, `findB4App`,
// `assertB4RoutesDir`, `registerTsxLoader`, `extractToolSchemasForRoute` and
// `extractToolTypesForRoute` ship from "@b4run/core/node". They read the
// filesystem / load the TypeScript compiler, and a barrel re-export is an
// import edge even for consumers that never call them. Their PURE siblings
// below (route segments, the type renderers) stay on this barrel — the fetch
// path calls `toRouteSegments`.
export {
  isPrivateSegment,
  isRouteGroupSegment,
  toRouteSegments,
} from "./discovery/route-segments.js"
export type { RuntimeEnv } from "./runtime-env.js"
export {
  __clearSeededRuntimeEnvForTests,
  readRuntimeEnv,
  seedRuntimeEnv,
} from "./runtime-env.js"
export type { ResolveStateFieldsOptions } from "./state/resolve-state-fields.js"
export { resolveStateFields } from "./state/resolve-state-fields.js"
export type { StaticMarkerFiles } from "./static-marker-fs.js"
export { staticMarkerFs } from "./static-marker-fs.js"
export type {
  GuardedSubagentResult,
  ResolveGuardedSubagentArgs,
} from "./subagents/policy.js"
export { resolveGuardedSubagent } from "./subagents/policy.js"
export type { ResolveSubagentRegistryArgs } from "./subagents/registry.js"
export {
  dispatchableSubagents,
  resolveSubagentRegistry,
} from "./subagents/registry.js"
export type {
  DescriptorRouteIndex,
  ResolvedDelegationRule,
  ResolvedSubagent,
} from "./subagents/types.js"
export type { ScopeInput, ToolOrigin } from "./tool-scope.js"
export { impliedToolDenials, resolveToolScope, toolOrigin } from "./tool-scope.js"
export {
  renderB4Types,
  renderRouteTypes,
} from "./typegen/render-route-types.js"
export {
  renderScenarioTypes,
  SCENARIO_TYPES_FILE,
} from "./typegen/render-scenario-types.js"
export type { RouteStateFields } from "./typegen/render-state-types.js"
export { renderStateTypes } from "./typegen/render-state-types.js"
export { renderToolTypes } from "./typegen/render-tool-types.js"
export type {
  B4Config,
  CorsConfig,
  DiscoveredB4App,
  DiscoverRoutesOptions,
  ExtractedToolSchema,
  ExtractedToolType,
  FindB4AppOptions,
  JsonSchemaProperty,
  LoadB4ConfigOptions,
  LoadedB4Config,
  NormalizedRouteModule,
  ResolvedStateField,
  RouteDefinition,
  RouteKind,
  RouteManifest,
  RouteSegment,
  RouteToolSchemas,
  RouteToolTypes,
  StateFieldReducer,
  VercelBuildConfig,
  VercelBuildRoute,
} from "./types.js"
