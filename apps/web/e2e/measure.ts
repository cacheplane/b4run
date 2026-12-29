/*
 * Functions that run inside the page. Playwright serialises each one, so they
 * may use only their argument and browser globals. Each returns one readable
 * line per violation (selector and measured numbers) and `[]` when the layout
 * holds, so a failure names what broke and by how much.
 */

export interface OverflowOptions {
  /** Elements that scroll sideways on purpose; what is inside may be wider. */
  readonly scrollRegions: readonly string[]
  /** Elements (and their descendants) that may cross the viewport's edge. */
  readonly allowed: readonly string[]
}

/**
 * Elements whose box crosses the left or right edge of the viewport. The
 * document's scrollWidth is not enough: `body` has `overflow-x: clip`, which
 * hides an overflow by cutting the content off.
 */
export function overflowViolations({ scrollRegions, allowed }: OverflowOptions): string[] {
  const viewport = document.documentElement.clientWidth
  const px = (value: number) => Math.round(value * 10) / 10
  const describe = (element: Element) => {
    const name = (e: Element) => {
      const hook = [...e.attributes].find((a) => a.name.startsWith("data-"))
      const attribute = hook ? `[${hook.name}${hook.value ? `="${hook.value}"` : ""}]` : ""
      return `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ""}${attribute}${[...e.classList]
        .slice(0, 3)
        .map((c) => `.${c}`)
        .join("")}`
    }
    const parent = element.parentElement
    return `${parent ? `${name(parent)} > ` : ""}${name(element)}`
  }
  const matchesAny = (element: Element, selectors: readonly string[]) =>
    selectors.some((selector) => element.matches(selector))

  // A declared region counts only while it really scrolls: if its overflow
  // rule is lost, its contents are measured like everything else.
  const exempt = (element: Element) => {
    for (let e: Element | null = element; e; e = e.parentElement) {
      if (matchesAny(e, allowed)) return true
      const style = getComputedStyle(e)
      if (e === element) continue
      if (/^(auto|scroll)$/.test(style.overflowX) && matchesAny(e, scrollRegions)) return true
      // Visually hidden text (a 1px clipped box) is for screen readers only.
      const box = e.getBoundingClientRect()
      if (/^(hidden|clip)$/.test(style.overflowX) && box.width <= 1 && box.height <= 1) return true
    }
    return false
  }

  const violations: string[] = []
  const reported = new Set<Element>()
  const scrollWidth = document.documentElement.scrollWidth
  if (scrollWidth > viewport) violations.push(`document scrollWidth ${scrollWidth} > ${viewport}`)
  window.scrollTo(100, window.scrollY)
  if (window.scrollX !== 0) violations.push(`document scrolls sideways by ${window.scrollX}px`)
  window.scrollTo(0, window.scrollY)

  for (const element of document.body.querySelectorAll("*")) {
    // Shapes inside an <svg> are clipped by it; the <svg> itself is measured.
    if (element.parentElement?.closest("svg")) continue
    const box = element.getBoundingClientRect()
    if (box.width === 0 || box.height === 0) continue
    if (box.left >= -1 && box.right <= viewport + 1) continue
    if (!element.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true }))
      continue
    if (exempt(element)) continue
    // Report the outermost offender once, not every word inside it.
    const inside = element.parentElement !== null && reported.has(element.parentElement)
    reported.add(element)
    if (inside) continue
    violations.push(
      `${describe(element)}: left ${px(box.left)}, right ${px(box.right)}, viewport ${viewport}`,
    )
  }
  return violations
}

/** The header's height, and every page container against the header's own. */
export function headerViolations({ docs }: { readonly docs: boolean }): string[] {
  const viewport = document.documentElement.clientWidth
  const px = (value: number) => Math.round(value * 10) / 10
  const edges = (element: Element) => {
    const box = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    return {
      left: px(box.left + Number.parseFloat(style.paddingLeft)),
      right: px(box.right - Number.parseFloat(style.paddingRight)),
    }
  }
  const violations: string[] = []
  const header = document.querySelector("body header")
  const bar = header?.querySelector(':scope > [data-ui="container"]')
  if (!header || !bar) return ["no header container found"]

  const height = px(header.getBoundingClientRect().height)
  if (height !== 64) violations.push(`header height ${height}, expected 64`)

  const reference = edges(bar)
  const gutter = Number.parseFloat(getComputedStyle(bar).paddingLeft)
  if (docs) {
    // Docs run edge to edge beside their sidebar: one gutter from each side.
    if (
      Math.abs(reference.left - gutter) > 0.5 ||
      Math.abs(viewport - gutter - reference.right) > 0.5
    )
      violations.push(
        `docs header spans ${reference.left} to ${reference.right}, expected ${gutter} to ${viewport - gutter}`,
      )
    return violations
  }

  const containers = [
    ...document.querySelectorAll('main [data-ui="container"], body footer [data-ui="container"]'),
  ].filter((e) => !e.parentElement?.closest('[data-ui="container"]'))
  if (containers.length < 2)
    violations.push(`found ${containers.length} page containers, expected 2+`)
  for (const [index, container] of containers.entries()) {
    const { left, right } = edges(container)
    if (Math.abs(left - reference.left) <= 0.5 && Math.abs(right - reference.right) <= 0.5) continue
    const section = container.closest("section, footer, header, main")
    const label = `${section?.tagName.toLowerCase()}${section?.id ? `#${section.id}` : ""}`
    violations.push(
      `container ${index + 1} in ${label} spans ${left} to ${right}, header ${reference.left} to ${reference.right}`,
    )
  }
  return violations
}

/** Images and videos that reserve no space, so the page moves as they load. */
export function mediaViolations(): string[] {
  return [...document.querySelectorAll("img, video")]
    .filter((e) => !(Number(e.getAttribute("width")) > 0 && Number(e.getAttribute("height")) > 0))
    .map(
      (e) =>
        `${e.tagName.toLowerCase()} ${e.getAttribute("src") ?? e.getAttribute("poster")}: width=${e.getAttribute("width")} height=${e.getAttribute("height")}`,
    )
}

/**
 * Controls under `root` whose hit area is smaller than 44x44. It walks out from
 * the centre with elementFromPoint, so padding drawn by a pseudo-element counts
 * and an area covered by something else does not.
 */
export function touchTargetViolations(root: Element): string[] {
  const violations: string[] = []
  const controls = root.querySelectorAll<HTMLElement>(
    'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="tab"], [role="button"]',
  )
  let measured = 0
  for (const control of controls) {
    if (!control.checkVisibility({ visibilityProperty: true })) continue
    // Controls of the closed menu and search dialogs, or behind an open one.
    const dialog = control.closest("dialog")
    if (dialog && dialog !== root && !dialog.open) continue
    measured += 1
    control.scrollIntoView({ block: "center", inline: "center", behavior: "instant" })
    const box = control.getBoundingClientRect()
    const x = box.left + box.width / 2
    const y = box.top + box.height / 2
    const hit = (dx: number, dy: number) => {
      const top = document.elementFromPoint(x + dx, y + dy)
      return top !== null && (top === control || control.contains(top))
    }
    // Half-pixel steps up to 22px, the most any side has to contribute.
    const reach = (dx: number, dy: number) => {
      let distance = 0
      while (distance < 22 && hit(dx * (distance + 0.5), dy * (distance + 0.5))) distance += 0.5
      return distance
    }
    const width = reach(-1, 0) + reach(1, 0)
    const height = reach(0, -1) + reach(0, 1)
    // One pixel of slack for a target whose centre falls between pixels.
    if (width >= 43 && height >= 43) continue
    const label = control.getAttribute("aria-label") ?? control.textContent?.trim() ?? ""
    violations.push(
      `${control.tagName.toLowerCase()} "${label.slice(0, 40)}": hit area ${width}x${height}, box ${Math.round(box.width)}x${Math.round(box.height)}, expected 44x44`,
    )
  }
  if (measured === 0) violations.push("no visible controls found")
  return violations
}
