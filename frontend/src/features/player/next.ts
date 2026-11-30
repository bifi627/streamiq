// The next episode: when the bar's button shows, and the countdown card at
// the end (NextCard.tsx).

export const COUNTDOWN = 10 // seconds from `ended` to the next episode
const BUTTON_LAST = 180 // the bar's "Next episode": the last 3 min only

/** The bar's "Next episode" button, at position (s) of duration (s). */
export const nextButton = (position: number, duration: number) =>
  duration > 0 && position >= duration - BUTTON_LAST

/** Whole seconds left on a countdown started at `from` (ms), at `now` (ms). */
export const secondsLeft = (from: number, now: number) =>
  Math.max(0, COUNTDOWN - Math.floor((now - from) / 1000))

/** What the card does with a key: Back cancels, an arrow moves between its
 * two buttons, Enter/Space the focused button's own; null: not the card's. */
export function cardKey(
  back: boolean,
  key: string,
): 'cancel' | 'other' | 'activate' | null {
  if (back) return 'cancel'
  if (key.startsWith('Arrow')) return 'other'
  return key === 'Enter' || key === ' ' ? 'activate' : null
}
