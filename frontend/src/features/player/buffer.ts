// The hls.js buffer settings of every load (hls.ts), in seconds and bytes.
import type { HlsConfig } from 'hls.js'
import type { Ranges } from '../../shared/problem.ts'
import { SKIP } from './keys.ts'

export const BUFFER = {
  // hls.js's 600 s for low bitrates is past a TV's MSE quota (bufferFullError).
  maxMaxBufferLength: 60,
  // Forward buffer = max(maxBufferSize in seconds at the level bitrate,
  // maxBufferLength). The default 30 s floor is ~230 MB at 4K/60 Mbps, past Chrome's
  // ~150 MB quota; a 4 s floor lets the budget rule (≤ 8 Mbps still gets 60 s).
  maxBufferLength: 4,
  maxBufferSize: 60 * 1000 * 1000, // hls.js's default, the budget above
  // The default (Infinity) fills it to the quota; then every append evicts first.
  backBufferLength: 3 * SKIP, // two −10 s in a row play from the buffer
} satisfies Partial<HlsConfig>

/** TV mode: half the forward budget. The LG TV holds 60–70 s at 10 Mbps and evicts
 * played media first: with 60 MB ahead, a second −10 s left the buffer. */
export const bufferFor = (tv: boolean) => ({
  ...BUFFER,
  maxBufferSize: tv ? BUFFER.maxBufferSize / 2 : BUFFER.maxBufferSize,
})

const HOLE = 0.1 // hls.js plays over a gap up to this (its maxBufferHole)
const EARLY = HOLE / 2 // audio and video of one range don't start together

/** After a seek back to t: just before the first range ahead not joined to t. */
export function dropFrom(r: Ranges, t: number): number | undefined {
  let end = t
  for (let i = 0; i < r.length; i++) {
    if (r.start(i) > end + HOLE) return r.start(i) - EARLY
    end = Math.max(end, r.end(i))
  }
  return undefined
}
