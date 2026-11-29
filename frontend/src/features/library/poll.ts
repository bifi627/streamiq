// The live route's two polls (pc.getStats() and GET /streamiq/route) pause
// while the player's control bar is hidden (#1047): getStats() hops through
// WebRTC's network thread, the one carrying the media, and the route request
// rides the tunnel next to the segments. Both badges that read them sit in
// the hidden bar or behind the player.

let hidden = false
const subs = new Set<() => void>()

/** Controls.tsx: the bar is hidden now (false again when the player closes). */
export function setBarHidden(h: boolean) {
  if (h === hidden) return
  hidden = h
  subs.forEach((f) => f())
}

export const onBar = (f: () => void) => {
  subs.add(f)
  return () => void subs.delete(f)
}
export const barHidden = () => hidden

/** useQuery options for a read every ms: none while the bar is hidden. Back
 * on, a read at once only if the last is older than ms (staleTime), then
 * every ms: no more reads than an unpaused poll, however often the bar shows. */
export const pollEvery = (ms: number, barHidden: boolean) => ({
  enabled: !barHidden,
  staleTime: ms,
  refetchInterval: ms,
})
