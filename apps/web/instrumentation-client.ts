import posthog, { type PostHogConfig } from "posthog-js"
import { shouldCaptureSignals } from "./app/lib/analytics/capture-gate"
import { beforeSend, privacyRequested } from "./app/lib/analytics/privacy"

export const POSTHOG_INIT_OPTIONS = {
  api_host: "/ingest",
  ui_host: "https://us.posthog.com",
  defaults: "2026-01-30",
  capture_pageview: "history_change",
  capture_pageleave: "if_capture_pageview",
  autocapture: true,
  capture_performance: { web_vitals: true },
  person_profiles: "identified_only",
  respect_dnt: true,
  disable_surveys: true,
  disable_session_recording: true,
  // Feature flag requests bypass before_send and can carry the unsanitized URL.
  advanced_disable_flags: true,
  disable_capture_url_hashes: true,
  mask_all_text: true,
  mask_all_element_attributes: true,
  mask_personal_data_properties: true,
  before_send: beforeSend,
} satisfies Partial<PostHogConfig>

const key = process.env.NEXT_PUBLIC_POSTHOG_KEY

if (
  typeof window !== "undefined" &&
  key &&
  shouldCaptureSignals({
    key,
    host: window.location.host,
    captureLocal: process.env.NEXT_PUBLIC_POSTHOG_CAPTURE_LOCAL === "true",
  }) &&
  !privacyRequested(key)
) {
  posthog.init(key, POSTHOG_INIT_OPTIONS)
}
