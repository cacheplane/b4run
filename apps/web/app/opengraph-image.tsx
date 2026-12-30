import { readFileSync } from "node:fs"
import { join } from "node:path"
import { ImageResponse } from "next/og"
import { webContentRoot } from "../lib/content-root"
import { COLOR } from "../lib/design-tokens"

// Node, not edge: the image has no params, so Next prerenders it at build and
// the CDN serves the PNG instead of running a function per request.
const font = readFileSync(
  join(webContentRoot(), "..", "public", "brand", "identity", "fonts", "HankenGrotesk-600.ttf"),
)

export const size = { width: 1200, height: 630 }
export const contentType = "image/png"
export const alt = "B4.run: Dropbox for agents"

// Supplied D2.2 wordmark, unchanged geometry; embedded for a network-free logo.
const wordmark =
  "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9Ii01IC01IDUyMiAxMTUiIHJvbGU9ImltZyIgYXJpYS1sYWJlbD0iYjQucnVuIj4KPHRpdGxlPmI0LnJ1biAvIEQyLjIgLyB3b3JkbWFyazwvdGl0bGU+CjxkZXNjPlNlbGVjdGVkIEQyLjIgd29ya2luZyBpZGVudGl0eS4gQ3VzdG9tIG5hdGl2ZSB2ZWN0b3IgZ2VvbWV0cnk7IHRyYW5zcGFyZW50IGJhY2tncm91bmQ7IG5vIGZvbnQgZGVwZW5kZW5jaWVzLjwvZGVzYz4KPGcgaWQ9ImxldHRlci1iIiB0cmFuc2Zvcm09InRyYW5zbGF0ZSgwLjAwMDAgMCkiIGZpbGw9IiMxMTExMTEiPgo8cGF0aCBkPSJNMCA0UTAgMCA0IDBIMjNWMzVDMzAgMjYgNDAgMjMgNTEgMjNDNzUgMjMgODkgNDAgODkgNjRDODkgODkgNzMgMTAzIDQ5IDEwM0MzNiAxMDMgMjggOTkgMjIgOTJWMTAwSDBaIE0yMiA2NEMyMiA4MCAzMSA4OSA0NiA4OUM2MSA4OSA2OSA3OCA2OSA2NEM2OSA0OCA2MCAzOCA0NiAzOEMzMSAzOCAyMiA0OCAyMiA2NFoiIGZpbGwtcnVsZT0iZXZlbm9kZCIgLz4KPC9nPgo8ZyBpZD0ibnVtZXJhbC00IiB0cmFuc2Zvcm09InRyYW5zbGF0ZSgxMDUgMCkiIGZpbGw9IiMxMTExMTEiPgo8cGF0aCBkPSJNMTkgMTJINDBMMjAgNTlINjFWMEg4MlY1OUg5NFY3OUg4MlYxMDBINjFWNzlIMFY1OVoiIGZpbGwtcnVsZT0iZXZlbm9kZCIgLz4KPC9nPgo8ZyBpZD0iZG9tYWluLWRvdCIgdHJhbnNmb3JtPSJ0cmFuc2xhdGUoMjE2IDApIiBmaWxsPSIjMTExMTExIj4KPGNpcmNsZSBjeD0iMTciIGN5PSI4MyIgcj0iMTciIC8+CjwvZz4KPGcgaWQ9ImxldHRlci1yIiB0cmFuc2Zvcm09InRyYW5zbGF0ZSgyNjkgMCkiIGZpbGw9IiMxMTExMTEiPgo8cGF0aCBkPSJNMCAyNUgyMUwyMiA0MEMyOCAyNyAzOSAyMSA1NSAyNUw1MSA0NUMzMiA0MiAyNCA1MiAyNCA2OVYxMDBIMFoiIGZpbGwtcnVsZT0iZXZlbm9kZCIgLz4KPC9nPgo8ZyBpZD0ibGV0dGVyLXUiIHRyYW5zZm9ybT0idHJhbnNsYXRlKDMzNiAwKSIgZmlsbD0iIzExMTExMSI+CjxwYXRoIGQ9Ik0wIDI1SDI0VjcwQzI0IDgyIDI4IDg4IDM4IDg4QzQ5IDg4IDU1IDgxIDU1IDY5VjI1SDc5VjEwMEg1OEw1NiA5MEM0OSAxMDAgNDEgMTA1IDI4IDEwNUM5IDEwNSAwIDkzIDAgNzNaIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiIC8+CjwvZz4KPGcgaWQ9ImxldHRlci1uIiB0cmFuc2Zvcm09InRyYW5zbGF0ZSg0MzAgMCkiIGZpbGw9IiMxMTExMTEiPgo8cGF0aCBkPSJNMCAyNUgyMUwyMyAzN0MzMCAyNyA0MCAyMiA1MyAyMkM3MyAyMiA4MiAzNSA4MiA1NFYxMDBINThWNThDNTggNDUgNTQgMzkgNDQgMzlDMzIgMzkgMjQgNDggMjQgNjNWMTAwSDBaIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiIC8+CjwvZz4KPC9zdmc+"

const row = { display: "flex", alignItems: "center" } as const
const TILES = [
  ["1", "Need you", COLOR.ink],
  ["2", "Working", COLOR.relay],
  ["1", "Finished", COLOR["rule-strong"]],
] as const

const ROWS = ["Release checklist", "Pricing page research"] as const

export default function OG() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        position: "relative",
        display: "flex",
        background: COLOR.page,
        color: COLOR.ink,
        fontFamily: "Hanken Grotesk",
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          width: 620,
          padding: "64px 0 64px 72px",
        }}
      >
        {/* biome-ignore lint/performance/noImgElement: ImageResponse renders the supplied SVG into a PNG. */}
        <img src={wordmark} width={190} height={42} alt="b4.run" />
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            fontSize: 100,
            lineHeight: 1.04,
            letterSpacing: "-0.035em",
          }}
        >
          <span>Dropbox</span>
          <span>for agents.</span>
        </div>
        <span style={{ fontSize: 26, color: COLOR["ink-muted"] }}>
          Agent Workspace for Mac and iPhone
        </span>
      </div>
      {/* The app's sidebar, running off the lower right corner. */}
      <div
        style={{
          position: "absolute",
          left: 684,
          top: 96,
          width: 560,
          height: 580,
          display: "flex",
          flexDirection: "column",
          gap: 20,
          padding: 32,
          border: `2px solid ${COLOR.rule}`,
          borderRadius: 28,
          background: COLOR.surface,
        }}
      >
        <div style={{ ...row, gap: 16 }}>
          {TILES.map(([count, label, mark]) => (
            <div
              key={label}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 4,
                width: 136,
                padding: 16,
                borderRadius: 16,
                background: COLOR["surface-raised"],
              }}
            >
              <div style={{ ...row, gap: 12, fontSize: 36 }}>
                <div
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: 10,
                    background: mark,
                  }}
                />
                {count}
              </div>
              <span style={{ fontSize: 20, color: COLOR["ink-muted"] }}>{label}</span>
            </div>
          ))}
        </div>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 12,
            width: 440,
            padding: 24,
            border: `2px solid ${COLOR.rule}`,
            borderRadius: 20,
            background: COLOR.page,
          }}
        >
          <span style={{ fontSize: 26 }}>Run the migration</span>
          <span style={{ fontSize: 22, color: COLOR["ink-muted"] }}>Wants to run a command.</span>
          <div style={{ ...row, gap: 12, marginTop: 8, fontSize: 22 }}>
            <div
              style={{
                display: "flex",
                padding: "8px 24px",
                borderRadius: 999,
                color: COLOR.page,
                background: COLOR.ink,
              }}
            >
              Allow once
            </div>
            <div
              style={{
                display: "flex",
                padding: "8px 24px",
                borderRadius: 999,
                background: COLOR["surface-raised"],
              }}
            >
              Deny
            </div>
          </div>
        </div>
        {ROWS.map((title) => (
          <div
            key={title}
            style={{
              ...row,
              justifyContent: "space-between",
              width: 440,
              padding: "0 8px",
            }}
          >
            <span style={{ fontSize: 26 }}>{title}</span>
            <div
              style={{
                width: 20,
                height: 20,
                borderRadius: 10,
                background: COLOR.relay,
              }}
            />
          </div>
        ))}
      </div>
    </div>,
    {
      ...size,
      fonts: [{ name: "Hanken Grotesk", data: font, weight: 600, style: "normal" }],
    },
  )
}
