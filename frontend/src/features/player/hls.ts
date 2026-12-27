// The hls.js instance of one load: fetches over the tunnel, logs what the
// device is asked to decode, shows the buffer state in the diagnostics, and
// reports failures (errors and stuck video appends) to the fallback
// chain (onFailure, profile.ts).
import Hls from 'hls.js'
// The ESM build Vite takes bundles no transmux worker: without workerPath,
// every segment is remuxed on the main thread. Emitted as a file of the build
// (worker-src 'self'); if it fails to load, hls.js remuxes on the main thread
// and raises a non-fatal demuxerWorker error, logged below.
import workerPath from 'hls.js/dist/hls.worker.js?url'
import { changed, diag, event } from '../../shared/diag'
import { ranges } from '../../shared/problem'
import { tvOn } from '../../shared/settings'
import { bufferFor } from './buffer'
import { tunnelLoader } from './loader'
import type { Failure } from './profile'
import { covers, STUCK_APPENDS } from '../library/items'
import { buffered, everyRange, evictions, removals, warnings } from './hlslog'
import { dropOnSeekBack } from './seekback'

export function newHls(
  pc: RTCPeerConnection,
  v: HTMLVideoElement,
  o: {
    startPosition: number
    watch: boolean // count stuck appends: stream copy or a fallback
    forced: boolean // debug: ?fail=<n> makes this load look stuck
    failed: (f: Failure) => void
  },
) {
  const rm = removals()
  const log = hlsLogger(rm)
  const h = new Hls({
    loader: tunnelLoader(pc),
    startPosition: o.startPosition,
    workerPath,
    debug: log,
    ...bufferFor(tvOn()),
  })
  // The logger is taken in the constructor. A truthy debug later would let a
  // listener's exception escape into hls.js (no internalException error, a
  // stalled SourceBuffer queue) and turn on the worker's console logs.
  h.config.debug = false
  event(`hls forward budget: ${h.config.maxBufferSize / 1e6} MB`)
  const rangesNow = bufferEvents(h, rm, log.flush)
  dropOnSeekBack(h, v, rm.seekBack)
  h.on(Hls.Events.ERROR, (_e, e) => {
    // A worker that failed to load raises a bare Event: no message to show.
    const why =
      e.event === 'demuxerWorker'
        ? 'worker failed, remuxing on the main thread'
        : e.error?.message
    event(
      `hls ${e.fatal ? 'FATAL' : 'error'}: ${e.details}${why ? ` (${why})` : ''}`,
    )
    event(rangesNow())
    // Audio fallback: the device can't take the audio Jellyfin sent
    // (e.g. 5.1 AAC on old webOS). Once per playback.
    const audio =
      e.sourceBufferName === 'audio' ||
      /audio/i.test(
        `${e.mimeType ?? ''} ${e.error?.message ?? ''} ${v.error?.message ?? ''}`,
      )
    o.failed({
      media: e.type === Hls.ErrorTypes.MEDIA_ERROR,
      fatal: e.fatal,
      audio,
      details: e.details,
    })
  })
  // What the device is asked to decode, and whether it says it can.
  h.on(Hls.Events.BUFFER_CODECS, (_e, d) =>
    Object.entries(d).forEach(([k, t]) => {
      const type = t?.codec && `${t.container};codecs="${t.codec}"`
      const m = t?.metadata
      if (type)
        event(
          `hls ${k}: ${type} supported=${MediaSource.isTypeSupported(type)}${m?.channelCount ? ` ${m.channelCount}ch` : ''}${m?.width ? ` ${m.width}x${m.height}` : ''}`,
        )
    }),
  )
  // Are segments parsed and appended, and where do audio and video land?
  // video.buffered is only their overlap; an empty video range here is the
  // stuck state the fallback below detects.
  let parsed = 0
  let appended = 0
  let r: Partial<Record<string, TimeRanges>> = {}
  const sb = () => {
    diag.sb = [
      `frags parsed ${parsed}`,
      `appends ${appended}`,
      ...Object.entries(r).map(([k, t]) => t && `${k} ${ranges(t)}`),
    ]
      .filter(Boolean)
      .join(' · ')
    changed()
  }
  h.on(Hls.Events.FRAG_PARSED, () => {
    parsed++
    sb()
  })
  let stuck = 0 // video appends in a row that left the playhead empty
  h.on(Hls.Events.BUFFER_APPENDED, (_e, a) => {
    appended++
    r = a.timeRanges
    sb()
    // fMP4 (HEVC/AV1-capable devices) muxes into one 'audiovideo' buffer.
    if (!o.watch || (a.type !== 'video' && a.type !== 'audiovideo')) return
    if (!o.forced && covers(a.timeRanges[a.type], v.currentTime)) stuck = 0
    else if (++stuck >= STUCK_APPENDS) o.failed('stuck')
  })
  return h
}

/** Moves where a load with no media yet starts. Before the manifest
 * (loadingEnabled is still false) hls.js reads it from the config; a load
 * stopped by an error stays stopped. */
export function moveStart(h: Hls, t: number) {
  h.config.startPosition = t
  if (h.loadingEnabled) h.startLoad(t)
}

const noop = () => undefined
const text = (a: unknown[]) => a.map(String).join(' ')

// hls.js's logger: its warnings, rate-limited, and the quota eviction it says
// only here go to the events; debug, info and error stay off (error has its event).
function hlsLogger(rm: ReturnType<typeof removals>) {
  const w = warnings()
  return {
    trace: noop,
    debug: noop,
    info: noop,
    error: noop,
    log: (...a: unknown[]) => rm.quota(text(a)),
    warn: (...a: unknown[]) => w.warn(text(a), Date.now()).forEach(event),
    flush: () => w.flush().forEach(event),
  }
}

// What hls.js does to the buffer, one event each; returns what reads every
// SourceBuffer's ranges now.
function bufferEvents(
  h: Hls,
  rm: ReturnType<typeof removals>,
  flushWarnings: () => void,
) {
  const sbs: Record<string, { buffered: TimeRanges }> = {}
  const ev = evictions()
  h.on(Hls.Events.BUFFER_CREATED, (_e, d) =>
    Object.entries(d.tracks).forEach(([k, t]) => t && (sbs[k] = t.buffer)),
  )
  h.on(Hls.Events.BACK_BUFFER_REACHED, (_e, d) => rm.backBuffer(d.bufferEnd))
  h.on(Hls.Events.BUFFER_FLUSHED, (_e, d) => {
    event(rm.flushed(d))
    if (!d.error) ev.removed(d.type, sbs[d.type].buffered)
  })
  h.on(Hls.Events.BUFFER_APPENDED, (_e, d) => {
    const now = d.timeRanges[d.type]
    if (now) ev.appended(d.type, now)
  })
  h.on(Hls.Events.FRAG_BUFFERED, (_e, d) => event(buffered(d.frag) + ev.take()))
  h.on(Hls.Events.DESTROYING, flushWarnings)
  return () => everyRange(sbs)
}
