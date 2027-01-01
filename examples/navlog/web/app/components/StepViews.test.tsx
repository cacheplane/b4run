// @vitest-environment jsdom
import { ApprovalCard } from "@b4run/ag-ui/react"
import type { ToolStep } from "@b4run/ag-ui/view"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, test, vi } from "vitest"
import { SheetControlContext } from "../lib/sheet-control"
import { SAMPLE_NAVLOG } from "../lib/test-fixtures"
import {
  ChartStepView,
  NAVLOG_STEP_LABELS,
  NAVLOG_STEP_RENDERERS,
  NavlogStepView,
} from "./StepViews"

function step(extra: Partial<ToolStep> & Pick<ToolStep, "name">): ToolStep {
  return { kind: "tool", id: "call_1", status: "done", args: "{}", startedAt: 0, ...extra }
}

describe("NavlogStepView", () => {
  test("a done navlog reads as a one-line summary with a way to the sheet", () => {
    const html = renderToStaticMarkup(
      <NavlogStepView
        step={step({ name: "computeNavlog", result: JSON.stringify(SAMPLE_NAVLOG) })}
      />,
    )
    expect(html).toContain("66 nm")
    expect(html).toContain("2 legs")
    expect(html).toContain("5.5 gal")
    expect(html).toContain("See the navlog sheet")
    expect(html).not.toContain("b4-step__detail")
  })

  test("the button opens the sheet through SheetControlContext", () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const openSheet = vi.fn()
    const container = document.createElement("div")
    const root = createRoot(container)
    act(() =>
      root.render(
        <SheetControlContext.Provider value={{ openSheet }}>
          <NavlogStepView
            step={step({ name: "computeNavlog", result: JSON.stringify(SAMPLE_NAVLOG) })}
          />
        </SheetControlContext.Provider>,
      ),
    )
    const button = container.querySelector("button")
    expect(button?.textContent).toBe("See the navlog sheet")
    act(() => button?.click())
    expect(openSheet).toHaveBeenCalledTimes(1)
    act(() => root.unmount())
  })

  test("a running call, or a result that is not a navlog, falls back to the kit's detail", () => {
    const running = renderToStaticMarkup(
      <NavlogStepView step={step({ name: "computeNavlog", status: "running", args: '{"a":1}' })} />,
    )
    expect(running).toContain("b4-step__detail")
    expect(running).not.toContain("See the navlog sheet")
    const garbage = renderToStaticMarkup(
      <NavlogStepView step={step({ name: "computeNavlog", result: "oops" })} />,
    )
    expect(garbage).toContain("Result")
    expect(garbage).toContain("oops")
  })
})

describe("ChartStepView", () => {
  test("draws the step's media parts", () => {
    const html = renderToStaticMarkup(
      <ChartStepView
        step={step({
          name: "renderChart",
          result: "Chart rendered.",
          parts: [
            {
              type: "image",
              source: { type: "data", value: "PHN2Zz4=", mimeType: "image/svg+xml" },
            },
          ],
        })}
      />,
    )
    expect(html).toContain('src="data:image/svg+xml;base64,PHN2Zz4="')
    expect(html).not.toContain("b4-step__detail")
  })

  test("with no parts, falls back to the kit's detail", () => {
    const html = renderToStaticMarkup(
      <ChartStepView step={step({ name: "renderChart", result: "Chart rendered." })} />,
    )
    expect(html).not.toContain("<img")
    expect(html).toContain("Chart rendered.")
  })
})

describe("the filing approval card", () => {
  test("shows the server's plan line as its title, and names the pilot's rows", () => {
    const html = renderToStaticMarkup(
      <ApprovalCard
        approval={{
          interruptId: "i1",
          kind: "tool",
          detail: {
            toolName: "fileFlightPlan",
            argsPreview: JSON.stringify({ navlogId: "KSTP-KRST-1a2b3c4d", personsOnBoard: 2 }),
          },
          offersAlways: false,
        }}
        agent="The agent"
        label="file N738ZU VG C172/L SG/C KSTP1400 N0110VFR DCT KRST0033 DOF/261006 E/0707 P/2"
        fields={NAVLOG_STEP_LABELS.fileFlightPlan?.fields}
        onDecide={() => {}}
      />,
    )
    expect(html).toContain("N0110VFR DCT")
    expect(html).toContain("People on board")
    expect(html).toContain("KSTP-KRST-1a2b3c4d")
  })
})

describe("NAVLOG_STEP_RENDERERS", () => {
  test("registers the navlog and chart views by tool name only", () => {
    expect(Object.keys(NAVLOG_STEP_RENDERERS).sort()).toEqual(["computeNavlog", "renderChart"])
  })
})
