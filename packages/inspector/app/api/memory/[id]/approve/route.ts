import { assertLocalRequest } from "../../../../../src/store/guard"
import { reviewMemory } from "../../../../../src/store/resolve"

export const dynamic = "force-dynamic"

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const denied = assertLocalRequest(req)
  if (denied) return denied
  const { id } = await ctx.params
  return reviewMemory(id, "approve")
}
