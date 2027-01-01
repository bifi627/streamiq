// A picture that stands still though the <video> plays and has data: what a weak
// device's hitch looks like from the page. Read from the element's frame count at
// each tick of the lag timer (diag.ts), so a length is good to about 100 ms.

/** How often the timer looks. */
export const TICK_MS = 100

/** One look at the <video>. */
export type Look = {
  ms: number // since the look before
  t: number // playhead, s
  frames: number // shown so far, as the element counts
  received: number // bytes over the tunnel so far
  playing: boolean
}

/** Should the picture move: not paused, seeking, hidden or short of data. The last
 * half second of the buffer doesn't count: a video can end before its audio. */
export const plays = (
  v: Pick<
    HTMLVideoElement,
    'paused' | 'seeking' | 'readyState' | 'currentTime'
  >,
  buf: [number, number] | undefined,
  hidden: boolean,
) =>
  !v.paused &&
  !v.seeking &&
  !hidden &&
  v.readyState >= 3 &&
  !!buf &&
  buf[1] - v.currentTime > 0.5

/** Several frames late at 24 fps: seen as a hitch. */
export const FREEZE_MS = 250

export const kB = (bytes: number) => `${Math.round(bytes / 1000)}kB`

/** Takes every look; returns the event line of a freeze that just ended. Counts
 * only once the frame count has moved since playing began: a start or a seek takes
 * a moment, and some TVs never count. */
export function freezes() {
  let from: Look | undefined // where the frame count last moved
  let moving = false
  let still = 0
  return (l: Look): string | undefined => {
    still += Math.min(l.ms, TICK_MS) // late: the page was busy, not the picture
    if (l.playing && l.frames === from?.frames) return undefined
    const line =
      from && moving && still >= FREEZE_MS
        ? `picture froze ${Math.round(still)} ms @${from.t.toFixed(1)}, ${kB(l.received - from.received)} received meanwhile`
        : undefined
    moving = l.playing && !!from
    from = l.playing ? l : undefined
    still = 0
    return line
  }
}
