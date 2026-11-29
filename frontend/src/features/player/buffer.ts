// The hls.js buffer settings of every load (hls.ts), in seconds and bytes.
import type { HlsConfig } from 'hls.js'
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
