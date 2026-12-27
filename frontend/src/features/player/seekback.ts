// A seek back that leaves the buffer: segments fetched again would meet the ones
// kept ahead, and the LG TV's decoder freezes at that join. So what is
// ahead goes, and hls.js appends in order again.
import Hls, { type Fragment } from 'hls.js'
import { dropFrom } from './buffer'

export function dropOnSeekBack(
  h: Hls,
  v: HTMLVideoElement,
  dropping: (from: number) => void,
) {
  let last = v.currentTime // the playhead before a seek
  let loading: Fragment | undefined
  let stale: Fragment | undefined // in flight at a seek back
  const drop = () => {
    const from = dropFrom(v.buffered, v.currentTime)
    if (from === undefined) return
    dropping(from)
    h.trigger(Hls.Events.BUFFER_FLUSHING, {
      startOffset: from,
      endOffset: Infinity,
      type: null,
    })
  }
  const played = () => {
    if (!v.seeking) last = v.currentTime
  }
  // Not a seek forward: hls.js's own nudge over a hole is one, and dropping what
  // is past the hole would fetch the same hole again.
  const seeking = () => {
    const back = v.currentTime < last
    last = v.currentTime
    if (!back) return
    stale = loading
    drop()
  }
  h.on(Hls.Events.FRAG_LOADING, (_e, d) => void (loading = d.frag))
  // hls.js lets a nearly downloaded segment finish: it lands ahead after the drop.
  h.on(Hls.Events.FRAG_BUFFERED, (_e, d) => {
    if (d.frag === loading) loading = undefined
    if (d.frag !== stale) return
    stale = undefined
    drop()
  })
  v.addEventListener('timeupdate', played)
  v.addEventListener('seeking', seeking)
  h.on(Hls.Events.DESTROYING, () => {
    v.removeEventListener('timeupdate', played)
    v.removeEventListener('seeking', seeking)
  })
}
