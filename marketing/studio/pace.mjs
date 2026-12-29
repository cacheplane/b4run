/** Words as they are spoken: "I'll" and "B4" are one each. */
export const words = (text) =>
  text.match(/[\p{L}\p{N}][\p{L}\p{N}’'.-]*/gu)?.length ?? 0;
/** Seconds a line takes at a pace. */
export const spoken = (text, wpm) => (words(text) * 60) / wpm;
