import Image from "next/image"
import Link from "next/link"

interface Props {
  readonly className?: string
  readonly imageClassName?: string
  /** `dark` is the black logo for light surfaces; `light` (default) the white one for dark. */
  readonly variant?: "light" | "dark"
}

export function BrandLogo({ className, imageClassName, variant = "light" }: Props) {
  const src =
    variant === "dark"
      ? "/brand/b4-logo-horizontal-black.svg"
      : "/brand/b4-logo-horizontal-white.svg"
  return (
    <Link
      href="/"
      className={`inline-flex min-h-11 shrink-0 items-center text-ink ${className ?? ""}`}
      aria-label="B4.run home"
    >
      <Image
        src={src}
        alt="B4.run"
        width={522}
        height={115}
        className={`block h-7 w-auto ${imageClassName ?? ""}`}
        priority
      />
    </Link>
  )
}
