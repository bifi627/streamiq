// A problem report: this browser's last 5 minutes of playback diagnostics (or the
// /diagnostics report) as plain text, sent by hand to a gateway (sendProblem.ts).
// No credentials, email or IPs.
import { kB } from './freeze.ts'
import { locale } from './i18n.ts'

export const WINDOW_MS = 5 * 60_000
/** The text's size as JSON: a tunnel request is one data-channel message, its
 * body at most the gateway's MaxBody (64 KiB), with room for the frame around it. */
export const MAX_BYTES = 60_000

/** Appends x to a ring of the last WINDOW_MS (by `at`, ms). ponytail: `max` entries
 * at most (memory); a busier 5 minutes loses its oldest. */
export function keep<T extends { at: number }>(a: T[], x: T, max = 2000) {
  a.push(x)
  while (a.length > max || a[0].at < x.at - WINDOW_MS) a.shift()
}

/** One playback sample, every 2 s while the player is open. */
export type Sample = {
  at: number // ms, wall clock
  t: number // playhead, s
  dropped: number // video frames since the element's load, as it counts them
  total: number
  lagMs: number // the worst main-thread lag since the last sample
  buf?: [number, number] // the buffered range that holds the playhead, s
  ready: number // readyState
  inFlight: number // tunnel requests
  // Bytes over the tunnel since the last sample; none in a previous run an older build saved.
  received?: number
}

/** How late a timer fired, ms, as main-thread lag: a hidden page's throttled
 * timers aren't. */
export const lag = (lateMs: number, hidden: boolean) =>
  hidden ? 0 : Math.max(0, Math.round(lateMs))

export type Ranges = {
  length: number
  start: (i: number) => number
  end: (i: number) => number
}

export const ranges = (r: Ranges) =>
  Array.from(
    { length: r.length },
    (_, i) => `${r.start(i).toFixed(1)}-${r.end(i).toFixed(1)}`,
  ).join(' ') || 'none'

/** The buffered range that holds t (a playhead a hair before a range's start
 * counts as in it), else the one t stalled at the end of (an underrun). */
export function around(r: Ranges, t: number): [number, number] | undefined {
  const all = Array.from({ length: r.length }, (_, i): [number, number] => [
    r.start(i),
    r.end(i),
  ])
  const hit = (end: (e: number) => boolean) =>
    all.find(([s, e]) => s <= t + 0.5 && end(e))
  return hit((e) => t < e) ?? hit((e) => t === e)
}

export type Identity = {
  at: Date
  totals: Totals
  build: string
  browser: string
  screen: string
  codecs: string
  settings: {
    quality: string
    compatible: boolean
    dataSaver: string // Automatic / On / Off
    saving: boolean // what Automatic decided
    raw: boolean
    tv: boolean
    untrusted: boolean
  }
  diagnostics: string // off / on, collapsed / on, open
  forced: string // how the report's tunnel was opened (relay.ts forcedLabel)
  network?: { type?: string; effectiveType?: string; saveData?: boolean }
  memory: Memory
  page: string
}

/** What the browser tells of its memory, in bytes / GB; Chromium only. */
export type Memory = {
  heap?: { usedJSHeapSize: number; jsHeapSizeLimit: number }
  deviceGB?: number
}

const mib = (b: number) => Math.round(b / 2 ** 20)

/** performance.memory is the JS heap only, cached up to 20 minutes by Chromium. */
export function memoryLine(m: Memory) {
  const told = [
    m.heap &&
      `JS heap ${mib(m.heap.usedJSHeapSize)} of ${mib(m.heap.jsHeapSizeLimit)} MB`,
    m.deviceGB !== undefined && `device ${m.deviceGB} GB`,
  ].filter(Boolean)
  return `memory: ${told.join(' · ') || 'not told'}`
}

const onOff = (b: boolean) => (b ? 'on' : 'off')

/** The block every report starts with: which build, browser and device settings. */
export function identity(i: Identity) {
  const s = i.settings
  const n = i.network
  const net = [
    n?.type,
    n?.effectiveType && `effective ${n.effectiveType}`,
    n?.saveData && 'save-data',
  ].filter(Boolean)
  return [
    'StreamIQ problem report',
    `time: ${iso(i.at)}`,
    totalsLine(i.totals),
    `build: ${i.build}`,
    `browser: ${i.browser}`,
    `screen: ${i.screen}`,
    `codecs: ${i.codecs}`,
    `settings: quality ${s.quality} · compatible mode ${onOff(s.compatible)} · data saver ${s.dataSaver} (${onOff(s.saving)}) · raw ${onOff(s.raw)} · TV mode ${onOff(s.tv)} · untrusted network ${onOff(s.untrusted)}`,
    `diagnostics: ${i.diagnostics}`,
    `relay forced: ${i.forced}`,
    `network: ${net.join(' · ') || 'not told'}`,
    memoryLine(i.memory),
    `page: ${i.page.split('?')[0]}`,
  ]
}

const pad = (n: number) => String(n).padStart(2, '0')

/** d as ISO 8601 in local time with its UTC offset (toISOString is UTC only). */
export function iso(d: Date) {
  const o = -d.getTimezoneOffset()
  const off = `${o < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(o) / 60))}:${pad(Math.abs(o) % 60)}`
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${off}`
}

/** ms as `1h 2m 3s`, leading zero units left out. */
export function duration(ms: number) {
  const s = Math.round(ms / 1000)
  const [h, m] = [Math.floor(s / 3600), Math.floor(s / 60) % 60]
  return [h && `${h}h`, (h || m) && `${m}m`, `${s % 60}s`]
    .filter(Boolean)
    .join(' ')
}

/** Counts the 5-minute window can't show. */
export type Totals = {
  uptimeMs: number
  tunnel?: { ageMs: number; requests: number; failed: number }
  heap?: Memory['heap']
}

export function totalsLine(t: Totals) {
  const n = t.tunnel
  return [
    `totals: page up ${duration(t.uptimeMs)}`,
    n
      ? `tunnel up ${duration(n.ageMs)}, ${n.requests} requests, ${n.failed} failed`
      : 'no tunnel',
    t.heap &&
      `JS heap ${mib(t.heap.usedJSHeapSize)} of ${mib(t.heap.jsHeapSizeLimit)} MB`,
  ]
    .filter(Boolean)
    .join(' · ')
}

const time = (at: number) => new Date(at).toLocaleTimeString(locale)

/** Frames since the sample before; its totals when there is none, or the
 * element started over (a new load). */
function frames(s: Sample, p?: Sample) {
  const d =
    p && s.total >= p.total && s.dropped >= p.dropped
      ? p
      : { dropped: 0, total: 0 }
  const dropped = s.dropped - d.dropped
  return `shown=${s.total - d.total - dropped} dropped=${dropped}${d === p ? '' : ' (since load)'}`
}

export const sampleLine = (s: Sample, prev?: Sample) =>
  `${time(s.at)} t=${s.t.toFixed(1)} ${frames(s, prev)} lag=${s.lagMs}ms buffered=${s.buf ? `${s.buf[0].toFixed(1)}-${s.buf[1].toFixed(1)} (${(s.buf[1] - s.t).toFixed(1)}s ahead)` : 'none'} ready=${s.ready} inflight=${s.inFlight}${s.received === undefined ? '' : ` received=${kB(s.received)}`}`

export const sampleLines = (a: Sample[]) =>
  a.map((s, i) => sampleLine(s, a[i - 1]))

export const eventLine = (e: { at: number; line: string }) =>
  `${time(e.at)} ${e.line}`

type Req = {
  at: number
  path: string
  ms?: number
  result?: string
  bytes?: number // the response body's, as far as it came
}

export const requestLine = (r: Req) =>
  `${time(r.at)} ${r.path} ${r.result === undefined ? 'in flight' : `${r.ms} ms ${r.result}${r.bytes === undefined ? '' : ` ${r.bytes} B`}`}`

/** A request that got an HTTP answer below 400. */
export const ok = (r: Req) => /^HTTP [23]\d\d$/.test(r.result ?? '')

const SCREEN = '/streamiq/screen/state'
/** A pause longer than this between two screen posts starts a new run. */
const RUN_GAP_MS = 15_000 // steady playback posts every 10 s

/** requestLine per request, but a screen's state posts as one
 * line per run, at its first post; a failed or unfinished one stands alone and
 * ends the run. */
export function requestLines(rs: Req[]) {
  type Run = { first: Req; last: number; n: number; slowest: number }
  const out: (string | Run)[] = []
  let run: Run | undefined
  for (const r of rs) {
    if (r.path !== SCREEN || !ok(r)) {
      if (r.path === SCREEN) run = undefined
      out.push(requestLine(r))
    } else if (run && r.at - run.last <= RUN_GAP_MS) {
      run.n++
      run.last = r.at
      run.slowest = Math.max(run.slowest, r.ms ?? 0)
    } else {
      run = { first: r, last: r.at, n: 1, slowest: r.ms ?? 0 }
      out.push(run)
    }
  }
  return out.map((l) =>
    typeof l === 'string'
      ? l
      : l.n === 1
        ? requestLine(l.first)
        : `${time(l.first.at)} ${SCREEN} x${l.n} until ${time(l.last)}, slowest ${l.slowest} ms`,
  )
}

// Jellyfin writes an item's id in this shape in its /videos/ URLs: no id of ours.
const UUID = /(\/videos\/)?\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/gi
const HEX4 = '[\\da-f]{1,4}'
const IPV6 = new RegExp(
  `\\b(?:(?:${HEX4}:){7}${HEX4}|(?:${HEX4}:){1,6}(?::${HEX4}){1,6})\\b|\\b(?:${HEX4}:){1,7}:|::${HEX4}(?::${HEX4}){0,6}\\b`,
  'gi',
)
const IPV4 = /\b(?:(?:0|[1-9]\d{0,2})\.){3}(?:0|[1-9]\d{0,2})\b/g

/** Drops every query string and hash after a path or URL (tokens ride there), any
 * email, IP and key fingerprint, and every UUID not in `known` (another
 * household's gateway in a path, an account). */
export const scrub = (s: string, known: readonly string[] = []) => {
  const t = s
    .replace(/(\/[^\s?#]*)[?#]\S*/g, '$1')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '<email>')
    .replace(/\b[\da-f]{64}\b/gi, '<fingerprint>')
    .replace(UUID, (id, item?: string) =>
      item || known.includes(id) ? id : '<id>',
    )
  // A user agent's versions (`Chrome/120.0.0.0`) look like addresses.
  return t.startsWith('browser: ')
    ? t
    : t.replace(IPV6, '<ip>').replace(IPV4, '<ip>')
}

/** cutFirst: its lines go before any other part's when the text is too long. */
export type Part = { title: string; lines: string[]; cutFirst?: boolean }

const size = (s: string) => new TextEncoder().encode(JSON.stringify(s)).length

/** The report's text: the head, then each part (oldest line first), scrubbed
 * (`known`: the ids it may name). Over `max` bytes as JSON, the longest cutFirst part
 * loses its oldest line until it fits; then, those empty, the longest other one. */
export function text(
  head: string[],
  parts: Part[],
  max = MAX_BYTES,
  known: readonly string[] = [],
) {
  const clean = (l: string) => scrub(l, known)
  const ps = parts.map((p) => ({ ...p, lines: p.lines.map(clean), cut: 0 }))
  const render = () =>
    [
      ...head.map(clean),
      ...ps.flatMap((p) => [
        '',
        `${p.title} (${p.lines.length}${p.cut ? `, ${p.cut} older cut to fit` : ''}):`,
        ...p.lines,
      ]),
    ].join('\n')
  // Line by line, not a re-render per drop: a TV builds this on a slow CPU. The
  // "cut to fit" counts are a few bytes each: the margin under MaxBody takes them.
  let over = size(render()) - max
  while (over > 0 && ps.length) {
    const first = ps.filter((p) => p.cutFirst && p.lines.length)
    const p = (first.length ? first : ps).reduce((a, b) =>
      b.lines.length > a.lines.length ? b : a,
    )
    const line = p.lines.shift()
    if (line === undefined) break
    p.cut++
    over -= size(line) // its quotes stand in for the escaped line end (\n)
  }
  return render()
}

/** What the button says while and after it sends. */
export type Sent = '' | 'Sending…' | 'Sent' | "Couldn't send"

/** Sends one report: 'Sent', or "Couldn't send" and one diagnostics event (`log`)
 * when post failed, e.g. an older gateway without the endpoint (404). Never throws:
 * playback goes on either way. */
export async function send(
  post: () => Promise<unknown>,
  log: (msg: string) => void,
): Promise<Sent> {
  try {
    await post()
    return 'Sent'
  } catch (e) {
    log(`problem report: not sent: ${e instanceof Error ? e.message : e}`)
    return "Couldn't send"
  }
}
