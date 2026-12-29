import { analyticsEnvironment } from "./privacy"

export interface CaptureGateInput {
  key: string | undefined
  host: string | undefined
  captureLocal: boolean
}

/** Only production hosts or explicitly opted-in loopback hosts can emit signals. */
export function shouldCaptureSignals({ key, host, captureLocal }: CaptureGateInput): boolean {
  if (!key?.trim()) return false
  const environment = analyticsEnvironment(host)
  return environment === "production" || (environment === "local" && captureLocal)
}
