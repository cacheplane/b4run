/** Get the current local time in an IANA time zone, such as "Asia/Tokyo". */
export default async (input: { readonly timeZone: string }) => {
  const time = new Date().toLocaleTimeString("en-US", { timeZone: input.timeZone })
  return { timeZone: input.timeZone, time }
}
