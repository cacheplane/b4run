import type { MDXComponents } from "mdx/types"
import { RequestPair } from "./app-router/RequestPair"
import { BeforeAfter } from "./BeforeAfter"
import { Figure } from "./Figure"
import {
  AfterHook,
  ApprovalRestart,
  CallGates,
  ConversationRestart,
  FactoryTests,
  FolderGrows,
  PoolLifetime,
  PoolScope,
  ReloadMidApproval,
  RenameInput,
  ReturnDirect,
  SchemaApplied,
  ScriptedRun,
  ThreadSandboxes,
  ToolStepEndings,
  WorkspaceHandover,
  WouldTestNotice,
} from "./lazy-figures"
import { ApprovedCommand } from "./release-0-8/ApprovedCommand"
import { AlwaysScope } from "./release-0-13/AlwaysScope"
import { MergedLabels } from "./release-0-14/MergedLabels"
import { FailedLabel } from "./release-0-15/FailedLabel"
import { SideBySide, SideBySidePane } from "./SideBySide"
import { VerdictSwap } from "./software-factory/VerdictSwap"
import { OneTool } from "./why-we-built-b4/OneTool"

/**
 * Components only blog posts can use; the post page adds them to the site's map
 * (mdx-components.tsx). Register a post's own figures here: client ones from
 * `lazy-figures.tsx`, server ones straight from the post's folder.
 */
export const blogMdxComponents: MDXComponents = {
  Figure,
  BeforeAfter,
  SideBySide,
  SideBySidePane,
  ToolStepEndings,
  FailedLabel,
  ScriptedRun,
  WouldTestNotice,
  CallGates,
  SchemaApplied,
  AfterHook,
  ReturnDirect,
  ReloadMidApproval,
  ApprovedCommand,
  MergedLabels,
  ThreadSandboxes,
  AlwaysScope,
  WorkspaceHandover,
  OneTool,
  RenameInput,
  FolderGrows,
  RequestPair,
  ConversationRestart,
  ApprovalRestart,
  PoolScope,
  PoolLifetime,
  FactoryTests,
  VerdictSwap,
}
