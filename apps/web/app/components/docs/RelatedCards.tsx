import Link from "next/link"
import { Icon } from "../ui/Icon"

export interface RelatedCardItem {
  readonly href: string
  readonly title: string
  readonly subtitle?: string
}

interface RelatedCardsProps {
  readonly items: ReadonlyArray<RelatedCardItem>
}

export function RelatedCards({ items }: RelatedCardsProps) {
  return (
    <div data-related-cards className="my-6 grid grid-cols-1 gap-4 md:grid-cols-2">
      {items.map((item) => (
        <Link key={item.href} href={item.href} data-ui="card" data-link-card>
          <strong>{item.title}</strong>
          <Icon name="arrowRight" />
          {item.subtitle ? <span data-card-note>{item.subtitle}</span> : null}
        </Link>
      ))}
    </div>
  )
}
