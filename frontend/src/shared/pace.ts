/** Ms until diag.ts may tell its subscribers again, given when it last did:
 * at most once per `every` ms, 0 = now. */
export const tellIn = (now: number, last: number, every = 1000) =>
  Math.max(0, last + every - now)
