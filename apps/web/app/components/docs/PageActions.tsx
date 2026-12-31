"use client"

import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react"
import { CopyStatus, useCopyFeedback } from "../copy-feedback"
import { SurfaceGlow } from "../SurfaceGlow"
import { Button } from "../ui/Button"
import { Icon } from "../ui/Icon"
import { pageUrl, sourceSlug } from "./page-actions"

interface PageActionsProps {
  readonly slug: string
  /** The page's coding-agent prompt, when it has one. */
  readonly promptBody?: string
}

const GITHUB_EDIT_BASE = "https://github.com/cacheplane/b4run/edit/main/apps/web/content/docs"

function aiPrompt(slug: string): string {
  return `Read this B4.run docs page and help me apply it to my project: ${pageUrl(slug)}`
}

interface MenuItemBase {
  readonly key: string
  readonly icon: ReactNode
  readonly title: string
  readonly subtitle: string
}

type MenuItem =
  | (MenuItemBase & { readonly kind: "action"; readonly onSelect: () => void })
  | (MenuItemBase & { readonly kind: "link"; readonly href: string })

const STATUS_MESSAGES = {
  page: { idle: "", copied: "Page copied", error: "Copy failed" },
  prompt: { idle: "", copied: "Prompt copied", error: "Copy failed" },
} as const

function markdownPath(slug: string): string {
  return `/api/markdown/${sourceSlug(slug)}`
}

async function pageMarkdown(slug: string): Promise<string> {
  const response = await fetch(markdownPath(slug))
  if (!response.ok) throw new Error(String(response.status))
  return response.text()
}

/**
 * The same actions on every docs page: a "Copy page" button, and a menu
 * button (APG menu-button pattern: focus moves into the menu, arrow keys move
 * between items, Escape returns focus to the button) for the agent prompt,
 * the Markdown source, AI assistants, and editing on GitHub.
 */
export function PageActions({ slug, promptBody }: PageActionsProps) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState<keyof typeof STATUS_MESSAGES>("page")
  const { state, copy } = useCopyFeedback()
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  // Which item to focus when the menu opens: first (click, Enter, ArrowDown) or last (ArrowUp).
  const focusOnOpen = useRef<"first" | "last">("first")
  const menuId = useId()
  const triggerId = useId()

  const items: MenuItem[] = [
    ...(promptBody
      ? [
          {
            kind: "action" as const,
            key: "prompt",
            icon: <Icon name="copy" />,
            title: "Copy agent prompt",
            subtitle: "Paste it into your coding agent",
            onSelect: () => {
              setCopied("prompt")
              void copy(promptBody)
            },
          },
        ]
      : []),
    {
      kind: "link",
      key: "markdown",
      icon: <Icon name="page" />,
      title: "View as Markdown",
      subtitle: "The page's source as plain text",
      href: markdownPath(slug),
    },
    {
      kind: "link",
      key: "chatgpt",
      icon: <Icon name="chat" />,
      title: "Open in ChatGPT",
      subtitle: "Ask ChatGPT about this page",
      href: `https://chatgpt.com/?hints=search&q=${encodeURIComponent(aiPrompt(slug))}`,
    },
    {
      kind: "link",
      key: "claude",
      icon: <Icon name="chat" />,
      title: "Open in Claude",
      subtitle: "Ask Claude about this page",
      href: `https://claude.ai/new?q=${encodeURIComponent(aiPrompt(slug))}`,
    },
  ]

  // Generated pages have no MDX edit destination.
  if (!slug.startsWith("api/") || slug.split("/").length <= 2) {
    items.push({
      kind: "link",
      key: "github",
      icon: <Icon name="pencil" />,
      title: "Edit on GitHub",
      subtitle: "Suggest changes in a pull request",
      href: `${GITHUB_EDIT_BASE}/${sourceSlug(slug)}.mdx`,
    })
  }

  const menuItems = () => [
    ...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
  ]

  const closeMenu = useCallback((returnFocus: boolean) => {
    setOpen(false)
    if (returnFocus) triggerRef.current?.focus()
  }, [])

  // Move focus into the menu when it opens.
  useEffect(() => {
    if (!open) return
    const all = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
    const target = focusOnOpen.current === "last" ? all.at(-1) : all[0]
    target?.focus()
  }, [open])

  // Close on a click outside.
  useEffect(() => {
    if (!open) return
    function onPointerDown(e: MouseEvent) {
      if (!containerRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", onPointerDown)
    return () => document.removeEventListener("mousedown", onPointerDown)
  }, [open])

  const onTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      focusOnOpen.current = event.key === "ArrowUp" ? "last" : "first"
      setOpen(true)
    }
  }

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const all = menuItems()
    const index = all.indexOf(document.activeElement as HTMLElement)
    const focusAt = (i: number) => all[(i + all.length) % all.length]?.focus()
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault()
        focusAt(index + 1)
        break
      case "ArrowUp":
        event.preventDefault()
        focusAt(index - 1)
        break
      case "Home":
        event.preventDefault()
        focusAt(0)
        break
      case "End":
        event.preventDefault()
        focusAt(all.length - 1)
        break
      case "Escape":
        event.preventDefault()
        closeMenu(true)
        break
      case "Tab":
        // Let focus leave naturally; the menu goes with it.
        setOpen(false)
        break
    }
  }

  const itemClass =
    "w-full text-left px-3 py-2 flex items-start gap-3 no-underline hover:bg-relay-tint focus:bg-relay-tint transition-colors"

  function renderItem(item: MenuItem) {
    const body = (
      <>
        <span className="flex h-5 items-center text-ink-muted shrink-0">{item.icon}</span>
        <span className="flex-1 min-w-0">
          <span className="block text-small font-medium text-ink">
            {item.title}
            {item.kind === "link" ? <span className="sr-only"> (opens in a new tab)</span> : null}
          </span>
          <span className="block text-small text-ink-muted">{item.subtitle}</span>
        </span>
      </>
    )
    if (item.kind === "link") {
      return (
        <a
          key={item.key}
          role="menuitem"
          tabIndex={-1}
          href={item.href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => closeMenu(false)}
          className={itemClass}
        >
          {body}
        </a>
      )
    }
    return (
      <button
        key={item.key}
        type="button"
        role="menuitem"
        tabIndex={-1}
        onClick={() => {
          item.onSelect()
          closeMenu(true)
        }}
        className={itemClass}
      >
        {body}
      </button>
    )
  }

  return (
    <div
      data-page-actions
      ref={containerRef}
      className="relative -mr-3 flex shrink-0 items-center md:mr-0 md:gap-2"
    >
      <CopyStatus
        state={state}
        messages={STATUS_MESSAGES[copied]}
        // Out of flow, so the result never shifts the buttons.
        className="absolute right-0 top-full mt-1 text-small text-ink-muted whitespace-nowrap"
      />
      <Button
        variant="ghost"
        size="sm"
        data-copy-page
        onClick={() => {
          setCopied("page")
          void copy(pageMarkdown(slug))
        }}
        title="Copy this page as Markdown, for pasting into an LLM"
        className="shrink-0 max-md:w-11 max-md:px-0"
      >
        <Icon name={state === "copied" && copied === "page" ? "check" : "page"} />
        <span className="max-md:sr-only">Copy page</span>
      </Button>

      <Button
        variant="ghost"
        size="icon"
        ref={triggerRef}
        id={triggerId}
        onClick={() => {
          focusOnOpen.current = "first"
          setOpen((o) => !o)
        }}
        onKeyDown={onTriggerKeyDown}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label="More page actions"
        className="shrink-0 lg:min-h-8 lg:w-8"
      >
        <Icon name="more" />
      </Button>

      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-labelledby={triggerId}
          onKeyDown={onMenuKeyDown}
          className="absolute right-3 md:right-0 top-full mt-2 w-80 z-30"
        >
          {items.map(renderItem)}
          <SurfaceGlow surface="actions" />
        </div>
      )}
    </div>
  )
}
