// Screen mode's pause icon: on the picture while it is paused, whoever paused it.
// No imports, so node:test runs it.

/** The video events that can change it. Not `emptied`: a paused reload (another
 * audio track) keeps the icon. */
export const PAUSE_EVENTS = ['play', 'pause', 'loadeddata', 'seeked', 'ended']

const HAVE_CURRENT_DATA = 2

/** The video stands still on a frame: not loading, not at its end. */
export const still = (v: {
  paused: boolean
  ended: boolean
  readyState: number
}) => v.paused && !v.ended && v.readyState >= HAVE_CURRENT_DATA

/** Blocked autoplay has its own text ("Press play to start"). */
export const pauseSign = (
  screen: boolean,
  isStill: boolean,
  blocked: boolean,
) => screen && isStill && !blocked
