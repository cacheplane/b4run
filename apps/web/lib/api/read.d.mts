import type { ApiIndex, Detail } from "./model"
export const index: ApiIndex
export function readDetail(href: string): Detail | undefined
export function packageVersion(packageName: string): string
