/** Stands in for the reader's own billing client, so the tool beside it compiles. */
export const billing = {
  async refund(orderId: number) {
    return { orderId, refunded: "$48.00" }
  },
}
