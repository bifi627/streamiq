// A problem report: this browser's last 5 minutes of playback diagnostics (or the
// /diagnostics report) as plain text, sent by hand to a gateway (sendProblem.ts).
// No credentials, email or IPs.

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
  dropped: number // video frames, as the element counts them
  total: number
  lagMs: number // the worst main-thread lag since the last sample
  ahead: number // seconds buffered past the playhead
  ready: number // readyState
  inFlight: number // tunnel requests
}

/** How late a timer fired, ms, as main-thread lag: a hidden page's throttled
 * timers aren't. */
export const lag = (lateMs: number, hidden: boolean) =>
  hidden ? 0 : Math.max(0, Math.round(lateMs))

type Ranges = {
  length: number
  start: (i: number) => number
  end: (i: number) => number
}

export const ranges = (r: Ranges) =>
  Array.from(
    { length: r.length },
    (_, i) => `${r.start(i).toFixed(1)}-${r.end(i).toFixed(1)}`,
  ).join(' ') || 'none'

/** Seconds buffered past t: to the end of the range that holds it (a playhead
 * a hair before a range's start counts as in it). */
export function ahead(r: Ranges, t: number) {
  for (let i = 0; i < r.length; i++)
    if (r.start(i) <= t + 0.5 && t < r.end(i)) return r.end(i) - t
  return 0
}

export type Identity = {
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
  }
  diagnostics: string // off / on, collapsed / on, open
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
    `build: ${i.build}`,
    `browser: ${i.browser}`,
    `screen: ${i.screen}`,
    `codecs: ${i.codecs}`,
    `settings: quality ${s.quality} · compatible mode ${onOff(s.compatible)} · data saver ${s.dataSaver} (${onOff(s.saving)}) · raw ${onOff(s.raw)} · TV mode ${onOff(s.tv)}`,
    `diagnostics: ${i.diagnostics}`,
    `network: ${net.join(' · ') || 'not told'}`,
    memoryLine(i.memory),
    `page: ${i.page.split('?')[0]}`,
  ]
}

const time = (at: number) => new Date(at).toLocaleTimeString()

export const sampleLine = (s: Sample) =>
  `${time(s.at)} t=${s.t.toFixed(1)} dropped=${s.dropped}/${s.total} lag=${s.lagMs}ms ahead=${s.ahead.toFixed(1)}s ready=${s.ready} inflight=${s.inFlight}`

export const eventLine = (e: { at: number; line: string }) =>
  `${time(e.at)} ${e.line}`

export const requestLine = (r: {
  at: number
  path: string
  ms?: number
  result?: string
}) =>
  `${time(r.at)} ${r.path} ${r.result === undefined ? 'in flight' : `${r.ms} ms ${r.result}`}`

/** Drops every query string after a path or URL (tokens ride there) and any email. */
export const scrub = (s: string) =>
  s
    .replace(/(\/[^\s?]*)\?\S*/g, '$1')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '<email>')

export type Part = { title: string; lines: string[] }

const size = (s: string) => new TextEncoder().encode(JSON.stringify(s)).length

/** The report's text: the head, then each part (oldest line first), scrubbed. Over
 * `max` bytes as JSON, the part with the most lines loses its oldest until it fits. */
export function text(head: string[], parts: Part[], max = MAX_BYTES) {
  const ps = parts.map((p) => ({ ...p, lines: p.lines.map(scrub), cut: 0 }))
  const render = () =>
    [
      ...head.map(scrub),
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
    const p = ps.reduce((a, b) => (b.lines.length > a.lines.length ? b : a))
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
