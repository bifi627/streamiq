// Resume: report the position every 10 s, on pause, seek and exit,
// straight to the viewer's UserData (/Sessions/Playing* is not on the gateway
// allowlist), with LastPlayedDate (Continue watching sorts by it) and
// Played: false (a partial rewatch is in progress again); the last 10 % and
// the end mark the item played (playState), also with LastPlayedDate (NextUp
// skips a played episode without one). A playback that didn't start from a
// saved position saves only once it has really played watchMin() (60 s):
// clicking through saves nothing. After VIEW_MIN
// (10 s) really played, the playback is one view in the gateway's watch history.
import { event, watchMin } from '../../shared/diag'
import { tunnelJson } from '../../shared/tunnel'
import * as jf from './jellyfin'
import { playState, WATCHED } from './items'
import { VIEW_MIN, VIEWS } from './views'

/** Starts reporting `v`'s position for `itemId` while `attached()` (no
 * reports while a reload detaches the media). `resumed()`: it started from a
 * saved position, so no minimum applies. The returned stop reports
 * once more and returns the last save, for the pages left behind. */
export function watchResume(
  pc: () => RTCPeerConnection,
  v: HTMLVideoElement,
  itemId: string,
  attached: () => boolean,
  resumed: () => boolean,
) {
  const min = watchMin()
  let lastSaved = -1
  let played = 0 // seconds really played: playhead steps, not seeks or pauses
  let lastT = -Infinity
  let viewed = false
  let saving: Promise<unknown> = Promise.resolve()
  const onTime = () => {
    const t = v.currentTime
    if (!v.seeking && t > lastT && t - lastT < 1) played += t - lastT
    lastT = t
    if (!viewed && played >= VIEW_MIN) {
      viewed = true
      tunnelJson(pc(), VIEWS, { itemId }).catch((e) =>
        event(`watch history: save failed: ${e}`),
      )
    }
  }
  const save = (state: typeof WATCHED) =>
    (saving = tunnelJson(pc(), jf.userData(itemId), {
      ...state,
      LastPlayedDate: new Date().toISOString(),
    }).catch((e) => event(`resume: save failed: ${e}`)))
  const report = () => {
    const t = Math.floor(v.currentTime)
    const enough = resumed() || played >= min
    // Not after the end: its `pause` comes before `ended` (Played: true).
    if (attached() && t > 0 && t !== lastSaved && enough && !v.ended) {
      lastSaved = t
      save(playState(v.currentTime, v.duration))
    }
  }
  const ended = () => save(WATCHED)
  const on: [string, () => void][] = [
    ['timeupdate', onTime],
    ['pause', report],
    ['seeked', report],
    ['ended', ended],
  ]
  on.forEach(([e, f]) => v.addEventListener(e, f))
  window.addEventListener('pagehide', report)
  const tick = setInterval(report, 10_000)
  return () => {
    clearInterval(tick)
    report()
    on.forEach(([e, f]) => v.removeEventListener(e, f))
    window.removeEventListener('pagehide', report)
    return saving
  }
}
