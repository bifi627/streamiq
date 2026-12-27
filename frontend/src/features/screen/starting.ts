// After a pick in Play on…: how long the phone's remote says the TV is starting.
// In memory, not in the URL or history: a reload doesn't start it again.

const START_MS = 15_000
const picks = new Map<string, number>()

/** The phone just sent a title to this screen. */
export const picked = (screenId: string, now = performance.now()) =>
  void picks.set(screenId, now)

/** The screen reported a title: the pick is done, a stop shows as idle at once. */
export const reported = (screenId: string) => void picks.delete(screenId)

/** How much longer an idle screen counts as starting, ms; 0 = it doesn't. */
export function startingMs(screenId: string, now = performance.now()) {
  const at = picks.get(screenId)
  return at === undefined ? 0 : Math.max(0, at + START_MS - now)
}
