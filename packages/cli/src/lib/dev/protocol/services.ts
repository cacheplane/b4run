import type { AdmissionService, AdmissionServiceOptions } from "../../runtime/admission.js"
import type { ExecutionHost } from "../../runtime/executor.js"
import type { createInputService } from "../../runtime/inputs.js"
import type { PermissionService } from "../../runtime/permissions.js"

export interface ProtocolServices extends AdmissionServiceOptions {
  readonly stateFields?: (
    agentId: string,
  ) => Promise<readonly import("@b4run/core").ResolvedStateField[]>
  readonly wakeExecution?: (
    accepted: import("../../runtime/admission.js").AdmissionResult,
  ) => Promise<void>
  readonly admission: AdmissionService
  readonly execution: ExecutionHost
  readonly permissions: PermissionService
  readonly inputs: ReturnType<typeof createInputService>
  /** False on a resource host lacking boot-owned execution stores. */
  readonly executionAvailable?: boolean
  readonly backgroundRuns: boolean
  readonly continueAfterDisconnect: boolean
  readonly historyKey?: CryptoKey
  readonly shutdown?: AbortSignal
  readonly apAttachMaxViewers?: number
  readonly apSseHeartbeatIntervalMs?: number
}
