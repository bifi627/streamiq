import { useEffect, useSyncExternalStore } from 'react'

// The live route's polls pause under the player's hidden control bar:
// getStats() hops through WebRTC's network thread, the one carrying the media.
let hidden = false
const subs = new Set<() => void>()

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
export const useBarHidden = () => useSyncExternalStore(onBar, barHidden)

/** Controls.tsx: shares whether its bar is visible while the player is open. */
export function useSharedBar(visible: boolean) {
  useEffect(() => setBarHidden(!visible), [visible])
  useEffect(() => () => setBarHidden(false), [])
  return visible
}

/** A read every ms, none while the bar is hidden; back on, one at once only
 * if the last is older than ms (staleTime): never more than an unpaused poll. */
export const pollEvery = (ms: number, barHidden: boolean) => ({
  enabled: !barHidden,
  staleTime: ms,
  refetchInterval: ms,
})
