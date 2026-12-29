import { Children, isValidElement, type ReactElement, type ReactNode } from "react"

interface StepsProps {
  readonly children: ReactNode
}

interface StepProps {
  readonly title: string
  readonly children: ReactNode
}

/** Numbered steps. The circle, the connecting hairline and spacing are in ui.css. */
export function Steps({ children }: StepsProps) {
  const steps = Children.toArray(children).filter((child): child is ReactElement<StepProps> =>
    isValidElement(child),
  )
  return (
    <ol data-prose-steps className="my-8 list-none pl-0">
      {steps.map((step, i) => (
        <li key={step.props.title ?? i}>
          <span data-step-number>{i + 1}</span>
          <div className="min-w-0">{step}</div>
        </li>
      ))}
    </ol>
  )
}

export function Step({ title, children }: StepProps) {
  return (
    <>
      <p data-step-title>{title}</p>
      <div data-step-body>{children}</div>
    </>
  )
}
