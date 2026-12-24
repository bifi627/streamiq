// When the TV posts its playback state (docs/protocol.md "Screens"): each post is
// a data channel, and the gateway moves a playing position on by itself.
import type { ScreenState } from '../gateways/api'
import { serial } from './serial.ts'

const TICKS_PER_MS = 10_000
const OFF_TICKS = 1500 * TICKS_PER_MS
const RESEND_MS = 10_000

/** Where a state posted ms ago puts the playhead now, as the gateway tells it. */
function predicted(s: ScreenState, ms: number) {
  if (s.paused || !s.itemId) return s.positionTicks
  const t = s.positionTicks + ms * TICKS_PER_MS
  return s.durationTicks
    ? Math.min(t, Math.max(s.durationTicks, s.positionTicks))
    : t
}

const besidesPosition = (s: ScreenState) =>
  JSON.stringify({ ...s, positionTicks: 0 })

/** Takes every state (about one a second), posts those the gateway needs: something
 * besides the position changed, the position isn't where the last post puts it,
 * RESEND_MS passed, or the last post failed. One at a time, in order; while
 * one is out, only the newest waits. */
export function statePoster(
  post: (s: ScreenState) => Promise<unknown>,
  now = () => performance.now(),
) {
  let last: { s: ScreenState; at: number } | undefined
  const send = serial(
    (s: ScreenState) =>
      post(s).catch(() => {
        last = undefined // the request log has the error
      }),
    () => true,
  )
  return (s: ScreenState) => {
    const at = now()
    const due =
      !last ||
      at - last.at >= RESEND_MS ||
      besidesPosition(s) !== besidesPosition(last.s) ||
      Math.abs(s.positionTicks - predicted(last.s, at - last.at)) > OFF_TICKS
    if (!due) return
    last = { s, at }
    send(s)
  }
}
