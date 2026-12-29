"use client"

import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
  useId,
  useRef,
  useState,
} from "react"
import { useSectionName } from "./section-name"
import { onTabListKeyDown } from "./tablist"

interface TabsProps {
  readonly children: ReactNode
}

interface TabProps {
  readonly label: string
  readonly children: ReactNode
}

/** Pill tabs over a tinted card; styled by `[data-prose-tabs]` in ui.css. */
export function Tabs({ children }: TabsProps) {
  const tabs = Children.toArray(children).filter((child): child is ReactElement<TabProps> =>
    isValidElement(child),
  )
  const [active, setActive] = useState(0)
  const id = useId()
  const list = useRef<HTMLDivElement>(null)
  const name = useSectionName(list, "Options")
  if (tabs.length === 0) return null

  return (
    <div data-prose-tabs className="my-6">
      <div
        ref={list}
        role="tablist"
        aria-label={name}
        onKeyDown={(event) => onTabListKeyDown(event, active, setActive)}
      >
        {tabs.map((tab, i) => (
          <button
            key={tab.props.label}
            type="button"
            role="tab"
            id={`${id}-tab-${i}`}
            aria-selected={active === i}
            aria-controls={`${id}-panel`}
            tabIndex={active === i ? 0 : -1}
            onClick={() => setActive(i)}
          >
            {tab.props.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${active}`}>
        {tabs[active]?.props.children}
      </div>
    </div>
  )
}

export function Tab({ children }: TabProps) {
  return <>{children}</>
}
