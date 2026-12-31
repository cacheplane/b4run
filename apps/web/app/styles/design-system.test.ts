import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { contrast, themeTokens } from "../../lib/design-system-checks"
import { COLOR, SHIKI_FOREGROUNDS } from "../../lib/design-tokens"

const stylesDir = resolve(__dirname)
const tokensCss = readFileSync(resolve(stylesDir, "tokens.css"), "utf8")

const tokens = themeTokens(tokensCss)

const webRoot = resolve(stylesDir, "../..")

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path, out)
    else if (/\.(tsx?|css|webmanifest)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path)
  }
  return out
}

/** Drops `// …` and `/* … *\/` comments so a guard on markup does not trip on a doc comment. */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1")
}

const sources = [
  ...walk(resolve(webRoot, "app")),
  ...walk(resolve(webRoot, "lib")),
  resolve(webRoot, "mdx-components.tsx"),
  resolve(webRoot, "public/site.webmanifest"),
].map((path) => ({ path: path.slice(webRoot.length + 1), text: readFileSync(path, "utf8") }))

/** The `:root` rules after the theme block: spacing, layout and their breakpoints. */
const rootCss = tokensCss.slice(tokensCss.indexOf("\n:root {"))
const rootDefaults = rootCss.slice(0, rootCss.indexOf("@media"))
const mediaBlock = (query: string) =>
  new RegExp(`@media \\(${query}\\) \\{([\\s\\S]*?)\\n\\}`).exec(rootCss)?.[1] ?? ""

describe("token values (B4 Family v2)", () => {
  it.each([
    ["--color-page", "#ffffff"],
    ["--color-surface", "#f7f7f8"],
    ["--color-surface-raised", "#ececee"],
    ["--color-rule", "#e8e8e8"],
    ["--color-rule-strong", "#8a8a8e"],
    ["--color-ink", "#0d0d0d"],
    ["--color-ink-muted", "#5d5d5d"],
    ["--color-focus", "#0d0d0d"],
    ["--color-relay", "#b4ce37"],
    ["--color-relay-tint", "#eef4d0"],
    ["--color-relay-ink", "#2f3a0c"],
    ["--color-panel", "#0d0d0d"],
    ["--color-panel-strip", "#161617"],
    ["--color-panel-ink", "#ececec"],
    ["--color-panel-muted", "#b8b8bc"],
    ["--color-panel-dim", "#9c9c9c"],
    ["--color-panel-rule", "#262628"],
    ["--color-panel-accent", "#b4ce37"],
    ["--color-panel-removed", "#f0ae95"],
    ["--color-ok", "#1f6f3f"],
    ["--color-ok-tint", "#e3efe4"],
    ["--color-warn", "#8a5100"],
    ["--color-warn-tint", "#fff1ce"],
    ["--color-danger", "#962e1f"],
    ["--color-danger-tint", "#fbe8e5"],
  ])("%s is %s", (name, value) => {
    expect(tokens[name]).toBe(value)
  })

  it("declares exactly those colour roles, so a new one is a deliberate change here", () => {
    expect(Object.keys(tokens).filter((n) => n.startsWith("--color-"))).toHaveLength(25)
  })

  // size, line height, tracking, weight
  it.each([
    ["display", "clamp(42px, 5vw, 64px)", "1.04", "-0.035em", "600"],
    ["section", "clamp(34px, 4vw, 48px)", "1.08", "-0.035em", "600"],
    ["h1", "44px", "1.08", "-0.035em", "600"],
    ["h2", "30px", "1.2", "-0.025em", "600"],
    ["h3", "22px", "1.3", "-0.02em", "600"],
    ["lede", "19px", "1.55", undefined, undefined],
    ["body", "17px", "1.6", undefined, undefined],
    ["body-docs", "16px", "1.75", undefined, undefined],
    ["control", "15px", "1.4", undefined, undefined],
    ["small", "14px", "1.5", undefined, undefined],
    ["code", "13px", "1.65", undefined, undefined],
    ["micro", "12px", "1.5", undefined, undefined],
  ])("type rank %s is %s / %s", (rank, size, lineHeight, tracking, weight) => {
    expect(tokens[`--text-${rank}`]).toBe(size)
    expect(tokens[`--text-${rank}--line-height`]).toBe(lineHeight)
    expect(tokens[`--text-${rank}--letter-spacing`]).toBe(tracking)
    expect(tokens[`--text-${rank}--font-weight`]).toBe(weight)
  })

  it("steps the document headings down on phones", () => {
    const phone = mediaBlock("max-width: 47\\.999rem")
    expect(phone).toContain("--text-h1: 36px;")
    expect(phone).toContain("--text-h2: 26px;")
    expect(phone).toContain("--text-h3: 20px;")
  })

  it.each([
    ["--radius-control", "8px"],
    ["--radius-menu", "12px"],
    ["--radius-frame", "16px"],
    ["--radius-card", "20px"],
    ["--radius-panel", "28px"],
    ["--radius-pill", "999px"],
    ["--radius-*", "initial"],
    ["--shadow-*", "initial"],
    ["--inset-shadow-*", "initial"],
    ["--drop-shadow-*", "initial"],
  ])("%s is %s", (name, value) => {
    expect(tokens[name]).toBe(value)
  })

  it("uses Hanken Grotesk and JetBrains Mono, and nothing else", () => {
    expect(tokens["--font-sans"]).toMatch(/^var\(--font-hanken\)/)
    expect(tokens["--font-mono"]).toMatch(/^var\(--font-jetbrains-mono\)/)
    const imported = sources.flatMap(({ text }) =>
      [...text.matchAll(/import \{([^}]*)\} from "next\/font\/google"/g)].flatMap((m) =>
        (m[1] as string).split(",").map((name) => name.trim()),
      ),
    )
    expect(imported.sort()).toEqual(["Hanken_Grotesk", "JetBrains_Mono"])
  })
})

describe("geometry", () => {
  it("keeps every space step on the 4px grid, named by its multiple", () => {
    const steps = [...rootDefaults.matchAll(/--space-(\d+): (\d+)px;/g)]
    expect(steps.length).toBeGreaterThan(12)
    for (const [, step, px] of steps) expect(Number(px)).toBe(Number(step) * 4)
    expect(rootDefaults).toContain("--space-1: 4px;")
    expect(rootDefaults).toContain("--space-24: 96px;")
  })

  it("has one container, gutter, section gap and header height", () => {
    expect(rootDefaults).toContain("--container-page: 1180px;")
    expect(rootDefaults).toContain("--header-h: 64px;")
    expect(rootDefaults).toContain("--toc-width: 192px;")
    // Gutter 16 / 24 / 32, section gap 64 / 96.
    expect(rootDefaults).toContain("--site-gutter: var(--space-4);")
    expect(rootDefaults).toContain("--site-section-gap: var(--space-16);")
    expect(mediaBlock("min-width: 48rem")).toContain("--site-gutter: var(--space-6);")
    const desktop = mediaBlock("min-width: 64rem")
    expect(desktop).toContain("--site-gutter: var(--space-8);")
    expect(desktop).toContain("--site-section-gap: var(--space-24);")
    expect(desktop).toContain("--sidebar-width: 264px;")
  })

  it("has one set of blog post widths: text, media, wide figure, contents rail", () => {
    for (const line of [
      "--post-text: 600px;",
      "--post-media: 720px;",
      "--post-wide: 860px;",
      "--post-rail: 200px;",
    ])
      expect(rootDefaults).toContain(line)
  })

  it("sizes controls 32 / 36 / 44 and draws a 2px ring 2px off them", () => {
    for (const line of [
      "--control-sm: 32px;",
      "--control-md: 36px;",
      "--control-lg: 44px;",
      "--ring-width: 2px;",
      "--ring-offset: 2px;",
    ])
      expect(rootDefaults).toContain(line)
  })

  it("has one scale of surface insets and one gap", () => {
    // Full-width panel 24 / 40 / 48, half panel 24 / 32, card 24, tile 20, gap 16.
    for (const line of [
      "--panel-inset: var(--space-6);",
      "--panel-inset-half: var(--space-6);",
      "--card-inset: var(--space-6);",
      "--tile-inset: var(--space-5);",
      "--card-gap: var(--space-4);",
    ])
      expect(rootDefaults).toContain(line)
    const tablet = mediaBlock("min-width: 48rem")
    expect(tablet).toContain("--panel-inset: var(--space-10);")
    expect(tablet).toContain("--panel-inset-half: var(--space-8);")
    expect(mediaBlock("min-width: 64rem")).toContain("--panel-inset: var(--space-12);")
  })

  it("applies the section gap once between sections", () => {
    const ui = readFileSync(resolve(stylesDir, "ui.css"), "utf8")
    expect(ui).toMatch(/\[data-ui="section"\] \{\s*padding-block: var\(--site-section-gap\);/)
    expect(ui).toMatch(/\[data-ui="section"\] \+ \[data-ui="section"\] \{\s*padding-top: 0;/)
  })
})

describe("TS mirror", () => {
  it("matches every --color-* token in tokens.css exactly", () => {
    const fromCss = Object.fromEntries(
      Object.entries(tokens)
        .filter(([n]) => n.startsWith("--color-"))
        .map(([n, v]) => [n.slice("--color-".length), v]),
    )
    expect(COLOR).toEqual(fromCss)
  })
})

describe("contrast (WCAG AA)", () => {
  const text: Array<[string, string]> = [
    ["ink", "page"],
    ["ink", "surface"],
    ["ink", "surface-raised"],
    ["ink-muted", "page"],
    ["ink-muted", "surface"],
    ["ink-muted", "surface-raised"],
    ["ink-muted", "relay-tint"],
    ["page", "ink"],
    ["relay-ink", "relay-tint"],
    ["ink", "relay"],
    ["ink", "relay-tint"],
    ["ink", "warn-tint"],
    ["ink", "danger-tint"],
    ["ok", "ok-tint"],
    ["ok", "page"],
    ["warn", "warn-tint"],
    ["danger", "danger-tint"],
    ["danger", "surface-raised"],
    ["panel-ink", "panel"],
    ["panel-muted", "panel"],
    ["panel-dim", "panel"],
    ["panel-accent", "panel"],
    ["panel-removed", "panel"],
    ["panel-ink", "panel-rule"],
    ["panel-muted", "panel-rule"],
    ["panel-accent", "panel-rule"],
    ["panel-muted", "panel-strip"],
    ["panel-dim", "panel-strip"],
  ]
  it.each(text)("%s on %s ≥ 4.5:1", (fg, bg) => {
    expect(
      contrast(COLOR[fg as keyof typeof COLOR], COLOR[bg as keyof typeof COLOR]),
    ).toBeGreaterThanOrEqual(4.5)
  })
  it.each([
    ["focus", "page"],
    ["focus", "surface"],
    ["focus", "relay-tint"],
    ["rule-strong", "page"],
    ["rule-strong", "surface"],
    ["panel-accent", "panel-strip"],
  ] as Array<[string, string]>)("%s on %s ≥ 3:1 (non-text)", (fg, bg) => {
    expect(
      contrast(COLOR[fg as keyof typeof COLOR], COLOR[bg as keyof typeof COLOR]),
    ).toBeGreaterThanOrEqual(3)
  })
  it("lime is a fill, not text: it fails on white, carries ink, and the token table says so", () => {
    expect(contrast(COLOR.relay, COLOR.page)).toBeLessThan(3)
    expect(contrast(COLOR.ink, COLOR.relay)).toBeGreaterThanOrEqual(7)
    expect(tokensCss).toMatch(/--color-relay: #b4ce37;\s*\/\*.*fill/i)
  })
  it("never uses lime as a text colour outside the dark panel", () => {
    const hits = sources.flatMap(({ path, text }) =>
      [
        ...text.matchAll(/(?<![\w-])color:\s*var\(--color-relay\)|(?<![\w-])text-relay(?![\w-])/g),
      ].map((m) => `${path}: ${m[0]}`),
    )
    expect(hits).toEqual([])
  })
  it.each(SHIKI_FOREGROUNDS)("Shiki foreground %s ≥ 4.5:1 on the panel", (hex) => {
    expect(contrast(hex, COLOR.panel)).toBeGreaterThanOrEqual(4.5)
  })
})

describe("guard: earlier palettes and banned effects stay gone", () => {
  const forbidden: Array<[string, RegExp]> = [
    [
      "amber palette hex",
      /#(b45309|fef3c7|fafaf7|14110d|5a554c|6b6657|e6e3da|cfcabd|50534a|616459|55594f|62665b|d0d2c6)\b/i,
    ],
    [
      "Paper Relay palette hex",
      /#(f5f4f0|eeeee7|e8e8df|d6d6cc|75796a|fdfcfb|111111|595b53|e7edd1|424d18|627410|667811|17181b|202226|c4c8bc|a3aa99|4d5148|a12f25|c5d985)\b/i,
    ],
    [
      "legacy token names",
      /\b(accent-saas|accent-green|accent-blue|accent-purple|ink-dim|divider(-strong)?|text-display-(xl|l)|--b4-font-sans|--docs-(relay|tint)|color-olive|(text|decoration|bg|border)-olive|surface-sunk|inspector-surface|text-body-lg|text-eyebrow|column-max|font-inter)\b/,
    ],
    [
      "rounded-* utility that is not a radius role",
      /(?<![\w-])rounded(?!-(?:[trbl]{1,2}-)?(?:control|menu|frame|card|panel|pill)(?![\w-]))(?=[\s"'`-])/,
    ],
    [
      "shadows",
      /(?<![\w-])(?:drop-)?shadow-[a-z0-9]+|box-shadow|drop-shadow\(|backdrop-(?:blur|filter)/,
    ],
    ["gradients", /(?:linear|radial|conic)-gradient|\bbg-gradient|\bbg-linear/],
    [
      "classes that match no token",
      /\b(text-bg-primary|hover:border-text-muted|placeholder-text-muted)\b/,
    ],
    ["the docs-brand scope", /data-docs-brand/],
    ["dual Shiki output", /--shiki-(light|dark)/],
    ["literal ↗ in markup", /↗/],
    ["focus-visible utilities (the ring is global)", /focus-visible:(ring|outline)/],
  ]
  it.each(forbidden)("no %s", (_label, pattern) => {
    const arrow = pattern.source.includes("↗")
    const hits = sources.flatMap(({ path, text }) => {
      if (arrow && path.endsWith(".css")) return [] // ui.css draws it
      // The arrow guard is about JSX: a doc comment may name the glyph it replaces.
      const strip = arrow || /gradient|shadow|rounded/.test(pattern.source)
      const m = (strip ? stripComments(text) : text).match(pattern)
      return m ? [`${path}: ${m[0]}`] : []
    })
    expect(hits).toEqual([])
  })

  // The Open Graph images draw their own labels in Satori and are restyled
  // with their pages, not here.
  it("has no uppercase or letter-spaced label", () => {
    const hits = sources
      .filter(({ path }) => !/opengraph-image\.tsx$|^app\/og\//.test(path))
      .flatMap(({ path, text }) =>
        [
          ...stripComments(text).matchAll(
            /text-transform:\s*uppercase|textTransform:\s*["']uppercase|(?<=["'`\s])uppercase(?=["'`\s][^\n]*(?:className|\/?>))|className="[^"]*\buppercase\b|tracking-wid\w+|tracking-\[[0-9.]|letter-spacing:\s*(?!0[;\s])\+?[0-9.]|letterSpacing:\s*["']?[0-9.]/g,
          ),
        ].map((m) => `${path}: ${m[0]}`),
      )
    expect(hits).toEqual([])
  })

  it("has no accent bar down the left of a block", () => {
    const hits = sources.flatMap(({ path, text }) =>
      [
        ...stripComments(text).matchAll(
          /border-left(?:-width)?:\s*(?:[3-9]|\d\d)px[^;]*|(?<![\w-])border-l-[348]\b/g,
        ),
      ].map((m) => `${path}: ${m[0]}`),
    )
    expect(hits).toEqual([])
  })

  it("has no hex colour outside tokens.css, the TS mirror, the Shiki theme (and its generated syntax.css), and the OG image routes", () => {
    const allowed =
      /(styles\/tokens\.css|styles\/syntax\.css|lib\/shiki-theme\.ts|lib\/design-tokens\.ts|opengraph-image\.tsx|site\.webmanifest)$/
    const hits = sources
      .filter(({ path }) => !allowed.test(path))
      .flatMap(({ path, text }) =>
        [...text.matchAll(/#[0-9a-f]{3}\b|#[0-9a-f]{6}\b/gi)]
          .map((m) => m[0])
          .map((hex) => `${path}: ${hex}`),
      )
    expect([...new Set(hits)]).toEqual([])
  })

  it("has no named or functional colour in CSS outside tokens.css and print.css", () => {
    // `white-space` and friends are properties, not colours: the word must not
    // continue into a hyphenated identifier.
    const colour =
      /\b(white|black|red|blue|green|gray|grey|yellow|orange)\b(?!-)|rgba?\(|hsla?\(|oklch\(/
    const hits = sources
      .filter(({ path }) => path.endsWith(".css") && !/styles\/(tokens|print)\.css$/.test(path))
      .flatMap(({ path, text }) => {
        const m = stripComments(text).match(colour)
        return m ? [`${path}: ${m[0]}`] : []
      })
    expect(hits).toEqual([])
  })

  it("has exactly one @theme block, in tokens.css", () => {
    expect(stripComments(tokensCss).match(/@theme\b/g)).toHaveLength(1)
    const elsewhere = sources
      .filter(({ path }) => path.endsWith(".css") && !path.endsWith("styles/tokens.css"))
      .filter(({ text }) => /@theme\b/.test(stripComments(text)))
      .map(({ path }) => path)
    expect(elsewhere).toEqual([])
  })

  it("rounds corners only with the radius roles (or a circle, or square)", () => {
    const role = "var\\(--radius-(?:control|menu|frame|card|panel|pill)\\)"
    const allowed = new RegExp(`^(?:(?:0|50%|${role})(?:\\s+|$))+$`)
    // A 20px app icon with macOS corners: every role would turn it into a pebble.
    const icon = "components/framework/logo-mark.module.css: border-radius: 4px;"
    // The iPhone's corners are in proportion to its width, and share one centre.
    const phone =
      /^components\/phone\/phone-frame\.module\.css: border-radius: (?:var\(--screen-corner\)|calc\(var\(--screen-corner\) \+ [69]px\));$/
    const hits = sources
      .filter(({ path }) => path.endsWith(".css"))
      .flatMap(({ path, text }) =>
        [...stripComments(text).matchAll(/border(?:-[a-z]+)*-radius:\s*([^;]+);/g)]
          .filter((m) => !allowed.test((m[1] as string).trim()))
          .map((m) => `${path}: ${m[0]}`),
      )
      .filter((hit) => !hit.endsWith(icon) && !phone.test(hit.replace(/^app\//, "")))
    expect(hits).toEqual([])
  })
})

describe("guard: sizes come from the scales", () => {
  // Drawings, not text on the page: the redrawn Mac app on the home page, the
  // blog's SVG diagrams (sizes are viewBox units), and Satori's Open Graph images.
  const drawing =
    /components\/home\/(?:app-ui|app-window|visuals)\.module\.css$|blog\/diagrams\/|opengraph-image\.tsx$|^app\/og\//
  const styled = sources
    .filter(({ path }) => /\.(css|tsx)$/.test(path) && !drawing.test(path))
    .map(({ path, text }) => ({
      path,
      // Same length, so a match keeps its line number.
      text: text
        .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "))
        .replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1"),
    }))
  /** `path:line  match` for every match the test rejects. */
  const find = (
    pattern: RegExp,
    rejects: (match: RegExpMatchArray, path: string) => boolean = () => true,
  ) =>
    styled.flatMap(({ path, text }) =>
      [...text.matchAll(pattern)]
        .filter((m) => rejects(m, path))
        .map((m) => `${path}:${text.slice(0, m.index).split("\n").length} ${m[0].trim()}`),
    )
  const offGrid = (value: string) =>
    [...value.matchAll(/(?<![\w.])(\d*\.?\d+)(px|rem)\b/g)].some(([, n, unit]) => {
      const px = Number(n) * (unit === "rem" ? 16 : 1)
      // 1px and 2px are hairline and optical corrections, not spacing.
      return px > 2 && px % 4 !== 0
    })

  const fontSizes = () => [
    ...find(/(?<=[\s;{])(?:font-size:|font:)\s*([^;}]+)/g, (m) =>
      /(?<![\w-])\d*\.?\d+(?:px|rem|pt)\b/.test(m[1] as string),
    ),
    ...find(/(?<![\w-])text-\[(?:length:)?\d[^\]]*\]/g),
    ...find(/\bfontSize:\s*["']?\d[\w.]*/g, (m) => !/\dem$/.test(m[0])),
    ...find(/(?<![\w-])text-(?:xs|sm|base|lg|xl|\dxl)(?![\w-])/g),
  ]
  const spacing = () => [
    ...find(/(?<![\w-])(?:(?:padding|margin)(?:-[a-z]+)*|(?:row-|column-)?gap):\s*([^;}]+)/g, (m) =>
      offGrid(m[1] as string),
    ),
    // A Tailwind step is 4px, so a half step is 2px off the grid.
    ...find(/(?<![\w-])-?(?:[pm][trblxyse]?|gap(?:-[xy])?|space-[xy])-[1-9]\d*\.5(?![\w-])/g),
    ...find(/(?<![\w-])-?(?:[pm][trblxyse]?|gap(?:-[xy])?)-\[([^\]]+)\]/g, (m) =>
      offGrid(m[1] as string),
    ),
  ]
  /** 768, 1024 and 1280, and just below each. */
  const BREAKPOINTS = new Set(["48", "47.999", "64", "63.999", "80", "79.999"])
  /** Any other width, with the reason no layout step fits. */
  const BREAKPOINT_EXCEPTIONS: Record<string, string> = {}
  const breakpoints = () => [
    ...find(/@media[^{]*/g, (m, path) =>
      [...m[0].matchAll(/width[\s:<>=]*(\d*\.?\d+)(rem|px|em)\b/g)].some(([, n, unit]) => {
        const rem = String(unit === "px" ? Number(n) / 16 : Number(n))
        return !BREAKPOINTS.has(rem) && !BREAKPOINT_EXCEPTIONS[`${path}@${rem}`]
      }),
    ),
    ...find(/(?<![\w-])(?:(?:max-)?(?:sm|2xl)|(?:min|max)-\[[^\]]+\]):(?=[\w-])/g),
  ]

  it("sets every font size with a type token, or relative to its text", () => {
    expect(fontSizes()).toEqual([])
  })
  it("keeps padding, margin and gap on the 4px grid", () => {
    expect(spacing()).toEqual([])
  })
  it("turns layouts only at the shared breakpoints", () => {
    expect(breakpoints()).toEqual([])
  })
  it("catches a planted violation of each rule", () => {
    styled.push({
      path: "planted.css",
      text: ".a { font-size: 11px; padding: 4px 6px; }\n@media (max-width: 26rem) {}",
    })
    styled.push({ path: "planted.tsx", text: '"text-xs p-1.5 gap-[7px] sm:flex"' })
    const planted = (hits: readonly string[]) => hits.filter((hit) => hit.startsWith("planted"))
    expect(planted(fontSizes())).toHaveLength(2)
    expect(planted(spacing())).toHaveLength(3)
    expect(planted(breakpoints())).toHaveLength(2)
    styled.splice(-2)
  })
})

/**
 * Layout rules a tidy-up could delete with every other test still green: jsdom has
 * no layout, so nothing else notices.
 */
describe("contract: layout rules nothing else can see break", () => {
  const css = (path: string) => stripComments(readFileSync(resolve(webRoot, "app", path), "utf8"))
  /** The bodies of every rule whose selector is exactly `selector`, at any depth. */
  const bodies = (text: string, selector: string) =>
    [...text.matchAll(/([^{};]+)\{([^{}]*)\}/g)]
      .filter((m) => (m[1] as string).trim() === selector)
      .map((m) => m[2] as string)

  it.each([
    [
      "styles/base.css",
      "html",
      "scroll-padding-top: calc(var(--header-h) + var(--space-4));",
      "a linked heading lands below the sticky header",
    ],
    [
      "styles/ui.css",
      '[data-ui="reading-layout"] > aside',
      "position: sticky;",
      "the docs rails follow the article",
    ],
    [
      "styles/ui.css",
      '[data-ui="reading-layout"] > aside',
      "top: var(--header-h);",
      "the docs rails stop under the header",
    ],
    [
      "styles/ui.css",
      '[data-ui="reading-layout"] > aside',
      "align-self: start;",
      "a rail stretched to the row has no room to stick",
    ],
    [
      "styles/ui.css",
      '[data-ui="reading-layout"] > aside',
      "overflow-y: auto;",
      "a long sidebar scrolls on its own",
    ],
    [
      "styles/ui.css",
      '[data-ui="reading-layout"] > main',
      "min-width: 0;",
      "a wide code block scrolls inside the article instead of widening it",
    ],
    [
      "components/blog/blog.module.css",
      ".rail",
      "position: sticky;",
      "the blog contents follow the post",
    ],
    [
      "components/blog/blog.module.css",
      ".rail",
      "align-self: start;",
      "a stretched rail has no room to stick",
    ],
    [
      "components/homepage/header.module.css",
      ".header",
      "position: sticky;",
      "the header stays in reach",
    ],
  ])("%s: %s { %s } because %s", (path, selector, declaration) => {
    expect(bodies(css(path), selector).join("\n")).toContain(declaration)
  })

  it("clips sideways overflow on body and never hides it, which would unstick every rail", () => {
    const base = css("styles/base.css")
    expect(base).toMatch(/\bbody \{[^}]*overflow-x: clip;/)
    for (const [, selector = "", body = ""] of base.matchAll(/([^{};]+)\{([^{}]*)\}/g))
      if (/(?:^|[\s,])(?:html|body)$/.test(selector.trim()))
        expect(body, selector).not.toMatch(/overflow(?:-x)?:\s*(?:hidden|auto|scroll)/)
  })
})

describe("contract: input and display modes", () => {
  const ui = stripComments(readFileSync(resolve(stylesDir, "ui.css"), "utf8"))
  /** `text` without the contents of its `@media (hover: hover)` blocks. */
  const outsideHoverMedia = (text: string) => {
    let rest = text
    for (;;) {
      const at = rest.indexOf("@media (hover: hover)")
      if (at < 0) return rest
      let depth = 0
      let end = rest.indexOf("{", at)
      do {
        if (rest[end] === "{") depth++
        else if (rest[end] === "}") depth--
        end++
      } while (depth > 0)
      rest = rest.slice(0, at) + rest.slice(end)
    }
  }

  it.each([
    "styles/ui.css",
    "styles/base.css",
    "components/footer.module.css",
    "components/homepage/header.module.css",
    "components/blog/blog.module.css",
    "components/blog/figures/figures.module.css",
  ])("%s styles :hover only where there is a pointer", (path) => {
    const text = stripComments(readFileSync(resolve(webRoot, "app", path), "utf8"))
    expect(outsideHoverMedia(text)).not.toContain(":hover")
  })

  it("keeps surfaces, selected states and buttons visible in forced colors", () => {
    const block = ui.slice(ui.indexOf("@media (forced-colors: active)"))
    for (const surface of ["panel", "card", "chip", "kbd", "segmented"])
      expect(block).toContain(`[data-ui="${surface}"],`)
    expect(block).toMatch(/\[data-callout-type\],[\s\S]*border: 1px solid CanvasText;/)
    expect(block).toMatch(/\[data-ui="nav-item"\]\[aria-current\],[\s\S]*background: Highlight;/)
    expect(block).toMatch(
      /\[data-variant="primary"\][^{]*\{[^}]*forced-color-adjust: none;[^}]*background: ButtonText;/,
    )
  })

  it("draws the off-site arrow from Icon's own path, never from a character", () => {
    const icon = readFileSync(resolve(webRoot, "app/components/ui/Icon.tsx"), "utf8")
    const path = /arrowUpRight: <path d="([^"]+)"/.exec(icon)?.[1]
    expect(path).toBeTruthy()
    expect(ui).toContain(`%3Cpath d='${path}'/%3E`)
    expect(ui).not.toMatch(/[↗▶]/)
  })
})

describe("contract: print hides the site, not the page", () => {
  it("names the site header and footer, so a page's own header still prints", () => {
    const print = readFileSync(resolve(stylesDir, "print.css"), "utf8")
    expect(print).toContain('[data-signal-surface="header"]')
    expect(print).toContain("[data-site-footer]")
    expect(print).not.toMatch(/^\s*(?:header|footer)\s*[,{]/m)
  })
})

describe("contract: every referenced token is declared", () => {
  it("resolves every design variable (colour, type, font, radius, space, layout) to tokens.css", () => {
    const declared = new Set([
      ...Object.keys(tokens),
      ...[...rootCss.matchAll(/^\s*(--[\w-]+):/gm)].map((m) => m[1] as string),
    ])
    const missing = sources.flatMap(({ path, text }) =>
      [
        ...text.matchAll(
          /var\((--(?:color|text|font|radius|space|site|control|container|ring|panel|card|tile|post)-[\w-]+)/g,
        ),
      ]
        .map((m) => m[1] as string)
        .filter((name) => !declared.has(name) && !/^--font-(jetbrains-mono|hanken)$/.test(name))
        .map((name) => `${path}: ${name}`),
    )
    expect([...new Set(missing)]).toEqual([])
  })

  it("resolves every Tailwind colour utility to a declared role", () => {
    const roles = new Set(
      Object.keys(tokens)
        .filter((n) => n.startsWith("--color-"))
        .map((n) => n.slice(8)),
    )
    const nonColour =
      /^(left|right|center|justify|nowrap|wrap|clip|ellipsis|xs|sm|base|lg|xl|2xl|3xl|4xl|5xl|balance|pretty|transparent|current|inherit|t|b|l|r|x|y|display|section|h1|h2|h3|lede|body|body-docs|control|small|code|micro|link|none)$/
    const missing = sources
      .filter(({ path }) => path.endsWith(".tsx"))
      .flatMap(({ path, text }) =>
        [
          ...text.matchAll(
            /\b(?:text|bg|border|decoration|placeholder:text|hover:text|hover:bg|hover:border|focus:bg|group-hover:text)-([a-z][a-z-]*?)(?=[\s"'`/\]:])/g,
          ),
        ]
          .map((m) => m[1] as string)
          .filter((name) => !roles.has(name) && !nonColour.test(name))
          .map((name) => `${path}: ${name}`),
      )
    expect([...new Set(missing)]).toEqual([])
  })
})
