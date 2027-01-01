// On-page connection diagnostics for devices without devtools (TVs, phones).
// Always recorded (cheap ring buffers); the panel only shows when enabled via
// the Settings checkbox or `?debug`. Toggles live in localStorage
// because a TV can't edit the URL.

import { freezes, plays, TICK_MS } from './freeze.ts'
import { around, keep, lag, ok, ranges, type Sample } from './problem.ts'
import { tellIn } from './pace.ts'
import { errorLine, loadFailedLine, rejectionLine } from './pageError.ts'
import { recorder } from './previous.ts'
import { watchBrowser } from './pageEvents.ts'
import { onStorageFailed, readStored, writeStored } from './stored.ts'
import { locale } from './i18n.ts'

export type Req = {
  path: string
  at: number // Date.now() at the start
  t0: number
  ms?: number
  opened: boolean
  result?: string // "HTTP 200" | error text; unset while in flight
  bytes?: number // response body received
}

export const diag = {
  reqs: [] as Req[],
  events: [] as string[],
  pc: '', // "connection / ice" of the current session
  media: '', // <video> state while the player is open
  sb: '', // hls.js per-SourceBuffer ranges + fragment counters
  frames: '', // dropped/total video frames while the player is open
  playback: '', // what the player plays (engine.ts), for a problem report
  cpu: '', // sampler, only while diagnostics is on
  memory: '', // Chromium only
  lastRun: '', // "last run ended without closing the page: …"
  relay: '', // "relay: available|unavailable (…)" from the last broker `ready`
  received: 0, // response body bytes over every tunnel since the page load
  inFlight: 0,
  peak: 0,
}

/** One tunnel's request counts, for a report's totals line. */
export type Tunnel = { at: number; requests: number; failed: number }
const tunnels = new WeakMap<object, Tunnel>()

/** A tunnel to pc opens: its counts start. */
export const tunnelOpened = (pc: object) =>
  void tunnels.set(pc, { at: Date.now(), requests: 0, failed: 0 })
/** pc's counts since its tunnel opened. */
export const tunnelCounts = (pc: object) => tunnels.get(pc)

// Subscribers (the dock, /diagnostics) hear of changes at most once a second
// (pace.ts): during playback changed() fires many times a second, and a re-render
// per call is load on the slow device being measured. A flag toggle tells at once.
let version = 0
let told = -Infinity
let timer: ReturnType<typeof setTimeout> | undefined
const subs = new Set<() => void>()
function tell() {
  clearTimeout(timer)
  timer = undefined
  told = performance.now()
  subs.forEach((f) => f())
}
export function changed() {
  version++
  if (!subs.size || timer !== undefined) return
  const ms = tellIn(performance.now(), told)
  if (ms) timer = setTimeout(tell, ms)
  else tell()
}
export const subscribe = (f: () => void) => {
  subs.add(f)
  return () => void subs.delete(f)
}
export const snapshot = () => version

// Flag changes only, for what must not run on every changed(): the dock's
// on/off check reads localStorage.
let flags = 0
const flagSubs = new Set<() => void>()
export const subscribeFlags = (f: () => void) => {
  flagSubs.add(f)
  return () => void flagSubs.delete(f)
}
export const flagSnapshot = () => flags

const push = <T>(a: T[], x: T, max: number) => {
  a.push(x)
  if (a.length > max) a.shift()
}

/** The last 5 minutes of events and tunnel requests, for a problem report
 * (problem.ts): the dock's rings above are shorter. */
export const recent = {
  events: [] as { at: number; line: string }[],
  reqs: [] as Req[],
  samples: [] as Sample[],
}

/** The run before this page load, and this page's playbacks saved for the next. */
export const run = recorder(
  () => globalThis.localStorage,
  recent,
  () => diag.playback,
)
// Closing or reloading the page fires pagehide; a crash or a power-off doesn't.
globalThis.addEventListener?.('pagehide', () => run.closed(Date.now()))

export function event(msg: string) {
  push(diag.events, `${new Date().toLocaleTimeString(locale)} ${msg}`, 50)
  keep(recent.events, { at: Date.now(), line: msg })
  changed()
}
onStorageFailed(event)
if (globalThis.document) watchBrowser(globalThis, document, event) // none in unit tests

// From devtools (a TV's remote inspector) and the e2e, which drive the production
// build: no module URL to import there.
Object.assign(globalThis, { streamiqDiag: { event, snapshot } })

export function pcState(pc: RTCPeerConnection) {
  diag.pc = `${pc.connectionState} / ${pc.iceConnectionState}`
  event(`pc ${diag.pc}`)
}

/** Logs a <video>'s events and keeps diag.media current; returns the stop function. */
export function watchVideo(v: HTMLVideoElement) {
  const names = [
    'loadedmetadata',
    'canplay',
    'play',
    'playing',
    'pause',
    'waiting',
    'stalled',
    'seeking',
    'seeked',
    'error',
  ]
  const on = (e: Event) =>
    event(
      `video ${e.type}${v.error ? ` (code ${v.error.code} ${v.error.message})` : ''} @${v.currentTime.toFixed(1)}`,
    )
  names.forEach((n) => v.addEventListener(n, on))
  const unsample = sample(v)
  const t = setInterval(() => {
    // The decoder runs off the main thread: dropped frames are how its strain shows.
    const q = v.getVideoPlaybackQuality?.()
    diag.frames = q
      ? `${q.droppedVideoFrames}/${q.totalVideoFrames} dropped`
      : ''
    diag.media = `t=${v.currentTime.toFixed(1)} ready=${v.readyState} paused=${v.paused} ${v.videoWidth}x${v.videoHeight} muted=${v.muted} vol=${v.volume} buffered=${ranges(v.buffered)}${diag.frames && ` frames=${diag.frames}`}`
    changed()
  }, 1000)
  return () => {
    names.forEach((n) => v.removeEventListener(n, on))
    clearInterval(t)
    unsample()
    diag.media = ''
    diag.frames = ''
    diag.sb = ''
    changed()
  }
}

// The lag timer (TICK_MS): a block of the main thread longer than that between two
// samples still shows as that sample's lag.
const SAMPLE_MS = 2000

/** Keeps recent.samples of v, every SAMPLE_MS; returns the stop function. */
function sample(v: HTMLVideoElement) {
  recent.samples.length = 0 // a playback's samples only: the report names one item
  run.start()
  let prev = performance.now()
  let last = prev
  let worst = 0
  let received = diag.received
  const look = freezes()
  // The tick after a hidden spell is late too, also when timers stopped outright.
  let hidden = document.hidden
  const hide = () => (hidden ||= document.hidden)
  document.addEventListener('visibilitychange', hide)
  const t = setInterval(() => {
    const now = performance.now()
    const away = hidden || document.hidden
    worst = Math.max(worst, lag(now - prev - TICK_MS, away))
    const q = v.getVideoPlaybackQuality?.()
    const buf = around(v.buffered, v.currentTime)
    const froze = look({
      ms: now - prev,
      t: v.currentTime,
      frames: q ? q.totalVideoFrames - q.droppedVideoFrames : 0, // shown
      received: diag.received,
      playing: plays(v, buf, away),
    })
    if (froze) event(froze)
    hidden = document.hidden
    prev = now
    if (now - last < SAMPLE_MS) return
    last = now
    keep(recent.samples, {
      at: Date.now(),
      t: v.currentTime,
      dropped: q?.droppedVideoFrames ?? 0,
      total: q?.totalVideoFrames ?? 0,
      lagMs: worst,
      buf,
      ready: v.readyState,
      inFlight: diag.inFlight,
      received: diag.received - received,
    })
    received = diag.received
    run.tick(Date.now())
    worst = 0
  }, TICK_MS)
  return () => {
    clearInterval(t)
    document.removeEventListener('visibilitychange', hide)
  }
}

/** Tracks one tunnel request on pc; call the returned functions as it progresses. */
export function request(url: string, pc: object) {
  const n = tunnels.get(pc)
  if (n) n.requests++
  const r: Req = {
    path: url.split('?')[0],
    at: Date.now(),
    t0: performance.now(),
    opened: false,
  }
  push(diag.reqs, r, 20)
  keep(recent.reqs, r)
  diag.inFlight++
  diag.peak = Math.max(diag.peak, diag.inFlight)
  changed()
  return {
    opened() {
      r.opened = true
      changed()
    },
    done(result: string, bytes?: number) {
      if (r.result !== undefined) return
      r.result = result
      r.bytes = bytes
      if (n && !ok(r)) n.failed++
      r.ms = Math.round(performance.now() - r.t0)
      diag.inFlight--
      changed()
    },
  }
}

// A new flag also goes into storageReport.ts's list.
export const flag = (name: string) => readStored(`streamiq.${name}`) === '1'
export function setFlag(name: string, on: boolean) {
  writeStored(`streamiq.${name}`, on ? '1' : null)
  if (name === 'debug') {
    if (debugOn()) startSampler()
    else stop?.()
  }
  flags++
  flagSubs.forEach((f) => f())
  version++
  tell()
}
const q = () => new URLSearchParams(location.search)
export const debugOn = () => q().has('debug') || flag('debug')
/** Relay over TLS only: `?relay=tls` or the diagnostics checkbox. */
export const relayTlsOn = () => q().get('relay') === 'tls' || flag('relayTls')
/** Relay forced; TLS-only implies it. */
export const relayOn = () => q().has('relay') || flag('relay') || relayTlsOn()
/** "Force relay" off also drops TLS-only, which implies it. */
export function setRelay(on: boolean) {
  if (!on) setFlag('relayTls', false)
  setFlag('relay', on)
}
/** The diagnostics dock's sheet is open; collapsed until opened once. */
export const dockOpen = () => flag('dock')
/** The report's `diagnostics:` value. */
export const diagState = () =>
  debugOn() ? (dockOpen() ? 'on, open' : 'on, collapsed') : 'off'
/** ?fail=<n>: the first n player loads look stuck (forces the compatible escalation). */
export const failLoads = () => Number(q().get('fail')) || 0
/** Seconds a playback must really play before it saves anything;
 * localStorage `streamiq.watchMin` overrides it (e2e: 0). */
export function watchMin() {
  return Number(readStored('streamiq.watchMin') ?? 60)
}

// Errors nobody caught would otherwise vanish on a TV. Capture: a failed <script>,
// <link> or <img> load doesn't bubble, but its error event passes the window first.
addEventListener(
  'error',
  (e) => {
    const line =
      e.target && e.target !== globalThis
        ? loadFailedLine(e.target as Element)
        : errorLine(e)
    if (line) event(line)
  },
  true,
)
addEventListener('unhandledrejection', (e) => event(rejectionLine(e.reason)))

// CPU + memory sampler, only while diagnostics is on. A web page can't see
// a TV's temperature or power-off, but it can see main-thread load and, at the next
// start, that the last run never closed the page (power-off, tab killed for memory).
const TICK = 2000
const LAST = 'streamiq.lastSample'
export type Mem = { usedJSHeapSize: number; jsHeapSizeLimit: number }
export const mem = () => (performance as { memory?: Mem }).memory // Chromium only
const mb = (b: number) => Math.round(b / 2 ** 20)
const dropLast = () => writeStored(LAST, null)
let stop: (() => void) | undefined
const heap0 = mem()?.usedJSHeapSize ?? 0 // page load, even if the sampler starts later

function startSampler() {
  if (stop) return
  let prev = performance.now()
  let maxLag = 0
  let busy = 0 // ms of long tasks since the last tick
  let high = false // heap above 80% of its limit
  // observe() only warns on an unknown type, so check first (unsupported: no busy %)
  const obs = PerformanceObserver.supportedEntryTypes?.includes('longtask')
    ? new PerformanceObserver((l) =>
        l.getEntries().forEach((e) => (busy += e.duration)),
      )
    : undefined
  obs?.observe({ type: 'longtask' })
  const t = setInterval(() => {
    const now = performance.now()
    // Hidden pages get throttled timers: that's not load.
    const lag = document.hidden ? 0 : Math.max(0, Math.round(now - prev - TICK))
    const pct = Math.min(100, Math.round((busy / (now - prev)) * 100))
    prev = now
    busy = 0
    maxLag = Math.max(maxLag, lag)
    if (lag > 500) event(`cpu: lag spike ${lag} ms`)
    diag.cpu = `lag ${lag} ms (max ${maxLag}) · busy ${obs ? `${pct}%` : 'n/a'} · cores ${navigator.hardwareConcurrency ?? '?'}`
    const m = mem()
    if (m) {
      const dev = (navigator as { deviceMemory?: number }).deviceMemory
      const growth = mb(m.usedJSHeapSize - heap0)
      diag.memory = `heap ${mb(m.usedJSHeapSize)}/${mb(m.jsHeapSizeLimit)} MB (${growth < 0 ? '' : '+'}${growth} since load) · device ${dev ?? '?'} GB`
      const over = m.usedJSHeapSize > 0.8 * m.jsHeapSizeLimit
      if (over && !high) event(`memory: heap above 80% (${diag.memory})`)
      high = over
    }
    writeStored(
      LAST,
      [
        new Date().toLocaleString(locale),
        `cpu: ${diag.cpu}`,
        diag.memory && `memory: ${diag.memory}`,
        diag.frames && `frames: ${diag.frames}`,
      ]
        .filter(Boolean)
        .join(' · '),
    )
    changed()
  }, TICK)
  // Closing or reloading the page fires pagehide; a power-off or a killed tab doesn't.
  addEventListener('pagehide', dropLast)
  stop = () => {
    clearInterval(t)
    obs?.disconnect()
    removeEventListener('pagehide', dropLast)
    dropLast()
    diag.cpu = diag.memory = ''
    stop = undefined
  }
}

const lastSample = readStored(LAST)
if (lastSample) {
  diag.lastRun = `last run ended without closing the page: ${lastSample}`
  event(diag.lastRun)
  dropLast() // shown once; a running sampler writes a new one
}
if (globalThis.location && debugOn()) startSampler() // no location in unit tests
