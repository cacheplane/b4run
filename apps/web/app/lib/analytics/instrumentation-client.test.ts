// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const init = vi.hoisted(() => vi.fn())
vi.mock("posthog-js", () => ({ default: { init } }))

function setHost(host: string) {
  vi.stubGlobal("location", { ...window.location, host, hostname: host.split(":")[0] })
}

beforeEach(() => {
  init.mockClear()
  vi.resetModules()
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test")
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_CAPTURE_LOCAL", "")
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  localStorage.removeItem("__ph_opt_in_out_phc_test")
  vi.restoreAllMocks()
})

describe("instrumentation-client", () => {
  it("pins every init option", async () => {
    setHost("b4.run")
    const { POSTHOG_INIT_OPTIONS } = await import("../../../instrumentation-client")
    expect(POSTHOG_INIT_OPTIONS).toEqual({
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
      advanced_disable_flags: true,
      disable_capture_url_hashes: true,
      mask_all_text: true,
      mask_all_element_attributes: true,
      mask_personal_data_properties: true,
      before_send: expect.any(Function),
    })
  })

  it("calls init on b4.run", async () => {
    setHost("b4.run")
    const { POSTHOG_INIT_OPTIONS } = await import("../../../instrumentation-client")
    expect(init).toHaveBeenCalledTimes(1)
    expect(init).toHaveBeenCalledWith("phc_test", POSTHOG_INIT_OPTIONS)
  })

  it("does not call init on a preview host", async () => {
    setHost("b4-run-git-x.vercel.app")
    await import("../../../instrumentation-client")
    expect(init).not.toHaveBeenCalled()
  })

  it("only enables localhost with the explicit local opt-in", async () => {
    setHost("localhost:3000")
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_CAPTURE_LOCAL", "true")
    await import("../../../instrumentation-client")
    expect(init).toHaveBeenCalledTimes(1)
  })

  it("keeps previews dark even with both override flags", async () => {
    setHost("preview.vercel.app")
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_CAPTURE_LOCAL", "true")
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_CAPTURE_ANYWHERE", "true")
    await import("../../../instrumentation-client")
    expect(init).not.toHaveBeenCalled()
  })

  it.each([
    { doNotTrack: "1" },
    { doNotTrack: "yes" },
    { msDoNotTrack: "1" },
    { globalPrivacyControl: true },
  ])("honors browser privacy settings %o before init", async (settings) => {
    setHost("b4.run")
    vi.stubGlobal("navigator", settings)
    await import("../../../instrumentation-client")
    expect(init).not.toHaveBeenCalled()
  })

  it("honors window.doNotTrack before init", async () => {
    setHost("b4.run")
    vi.stubGlobal("doNotTrack", "1")
    await import("../../../instrumentation-client")
    expect(init).not.toHaveBeenCalled()
  })

  it.each(["localStorage", "cookie"])(
    "skips SDK initialization for an opt-out in %s",
    async (store) => {
      setHost("b4.run")
      if (store === "cookie")
        vi.spyOn(document, "cookie", "get").mockReturnValue("__ph_opt_in_out_phc_test=0")
      else localStorage.setItem("__ph_opt_in_out_phc_test", "0")
      await import("../../../instrumentation-client")
      expect(init).not.toHaveBeenCalled()
    },
  )

  it("skips initialization for a site exclusion even when the SDK is opted in", async () => {
    setHost("b4.run")
    localStorage.setItem("__ph_opt_in_out_phc_test", "1")
    vi.spyOn(document, "cookie", "get").mockReturnValue("theme=dark; site_analytics_opt_out=1")
    await import("../../../instrumentation-client")
    expect(init).not.toHaveBeenCalled()
  })

  it("allows explicit opt-in while ignoring another project's opt-out", async () => {
    setHost("b4.run")
    localStorage.setItem("__ph_opt_in_out_phc_test", "1")
    vi.spyOn(document, "cookie", "get").mockReturnValue("__ph_opt_in_out_other=0")
    await import("../../../instrumentation-client")
    expect(init).toHaveBeenCalledOnce()
  })

  it("fails closed when the browser blocks storage", async () => {
    setHost("b4.run")
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked")
      },
    })
    await import("../../../instrumentation-client")
    expect(init).not.toHaveBeenCalled()
  })

  it("does not call init without a key", async () => {
    setHost("b4.run")
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "")
    await import("../../../instrumentation-client")
    expect(init).not.toHaveBeenCalled()
  })
})
