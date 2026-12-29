"use client"

import { ErrorPage } from "./components/ErrorPage"

interface Props {
  readonly error: unknown
  readonly retry: () => void
}

/** An error below the root layout: the header and footer stay. */
export default function RouteError({ error, retry }: Props) {
  return <ErrorPage error={error} retry={retry} />
}
