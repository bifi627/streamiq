// The hls.js buffer settings of every load (hls.ts), in seconds and bytes.
import type { HlsConfig } from 'hls.js'
import type { Ranges } from '../../shared/problem.ts'
import { SKIP } from './keys.ts'

export const BUFFER = {
  // hls.js grows the forward buffer up to 600 s for low bitrates; a TV's
  // MSE quota fills long before that (bufferFullError on webOS).
  maxMaxBufferLength: 60,
  // Forward buffer = max(maxBufferSize in seconds at the level bitrate,
  // maxBufferLength). The default 30 s floor is ~230 MB at 4K/60 Mbps, past
  // Chrome's ~150 MB MSE quota (bufferFullError, re-fetches); a 4 s floor lets the
  // 60 MB budget rule (≤ 8 Mbps still gets 60 s).
  maxBufferLength: 4,
  maxBufferSize: 60 * 1000 * 1000, // hls.js's default, the budget above
  // Played media behind this leaves the buffer (hls.js keeps at least one
  // segment). The default (Infinity) fills the SourceBuffer to the browser's
  // quota, and from then on every append evicts first. 3 × SKIP: two
  // −10 s in a row still play from the buffer (a 10 s cap re-fetched).
  backBufferLength: 3 * SKIP,
} satisfies Partial<HlsConfig>

/** TV mode: half the forward budget. The LG TV's browser holds 60–70 s at
 * 10 Mbps and silently evicts played media first: with 60 MB ahead, a second
 * −10 s left the buffer. */
export const bufferFor = (tv: boolean) => ({
  ...BUFFER,
  maxBufferSize: tv ? BUFFER.maxBufferSize / 2 : BUFFER.maxBufferSize,
})

/** A gap up to this is no gap: hls.js plays over it (its maxBufferHole). */
const HOLE = 0.1

/** Where to drop the buffer from after a seek back to t: just before the first
 * range ahead that isn't joined to t. Undefined: nothing lies ahead of a gap. */
export function dropFrom(r: Ranges, t: number): number | undefined {
  let end = t
  for (let i = 0; i < r.length; i++) {
    // Half a hole early: audio and video of one range don't start together.
    if (r.start(i) > end + HOLE) return r.start(i) - HOLE / 2
    end = Math.max(end, r.end(i))
  }
  return undefined
}
