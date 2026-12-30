import { billing } from "../../../lib/billing.js"

/** Refund an order through billing. */
export default async (input: { readonly orderId: number }) => {
  return billing.refund(input.orderId)
}
