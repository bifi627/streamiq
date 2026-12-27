// The run before this page load: a playback's problem-report rings (diag.ts
// `recent`) saved in localStorage, so a report sent after a reload or a crash
// still holds them, as its "previous run" section.
import {
  WINDOW_MS,
  eventLine,
  requestLine,
  sampleLines,
  requestLines,
  type Part,
  type Sample,
} from './problem.ts'
import { locale } from './i18n.ts'
import { storageFailed } from './stored.ts'

const KEY = 'streamiq.previousRun'
/** At most one save per SAVE_MS during a playback: a TV's storage is slow. */
export const SAVE_MS = 10_000
/** A saved run older than this at report time is not the problem's. */
export const FRESH_MS = 10 * 60_000

type Req = Parameters<typeof requestLine>[0]
export type Rings = {
  events: { at: number; line: string }[]
  reqs: Req[]
  samples: Sample[]
}
/** `unclosed` is how a stored run reads after a crash, a hang or a power-off:
 * pagehide rewrites it `closed`. `running`: kept by this page after a failed send. */
export type Run = Rings & {
  at: number
  playback: string
  end: 'closed' | 'unclosed' | 'running'
  error?: string // the playback error that ended it
  unsent?: boolean // a report of it couldn't be sent
}
export type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const ENDED = {
  closed: 'the page was closed or reloaded',
  unclosed: 'without closing the page (a crash, a hang or a power-off)',
  running: 'not yet: this page',
}

export function endedLine(r: Run) {
  return [
    `ended: ${ENDED[r.end]}`,
    r.error && `, after ${r.error}`,
    r.unsent && `; a report of it couldn't be sent`,
  ]
    .filter(Boolean)
    .join('')
}

const time = (at: number) => new Date(at).toLocaleTimeString(locale)

/** The report's "previous run" section, led by how it ended; none for no run. */
export function previousParts(r: Run | undefined): Part[] {
  if (!r) return []
  return [
    {
      title: 'previous run',
      lines: [
        endedLine(r),
        `saved: ${time(r.at)}`,
        `playback: ${r.playback || 'nothing loaded'}`,
      ],
    },
    { title: 'previous run: samples', lines: sampleLines(r.samples) },
    {
      title: 'previous run: events',
      lines: r.events.map(eventLine),
      cutFirst: true,
    },
    {
      title: 'previous run: tunnel requests',
      lines: requestLines(r.reqs),
      cutFirst: true,
    },
  ]
}

// Storage can throw or be full (private mode, a TV): saving never breaks playback.
function read(s: Store | undefined): Run | undefined {
  try {
    const v = s?.getItem(KEY)
    return v ? (JSON.parse(v) as Run) : undefined
  } catch (e) {
    storageFailed('read', KEY, e)
    return undefined
  }
}
function write(s: Store | undefined, r: Run) {
  try {
    s?.setItem(KEY, JSON.stringify(r))
  } catch (e) {
    storageFailed('write', KEY, e)
  }
}

/** The rings' last WINDOW_MS, copied: a playback's rings go on changing. */
const snap = (r: Rings, now: number): Rings => {
  const last = <T extends { at: number }>(a: T[]) =>
    a.filter((x) => x.at >= now - WINDOW_MS)
  return {
    events: last(r.events),
    reqs: last(r.reqs).map((q) => ({ ...q })),
    samples: last(r.samples),
  }
}

/** Saves one page's playbacks and keeps the run read at load; `store` is
 * localStorage (a getter: it can throw on access). */
export function recorder(
  store: () => Store | undefined,
  rings: Rings,
  playback: () => string,
) {
  const s = () => {
    try {
      return store()
    } catch (e) {
      storageFailed('read', KEY, e)
      return undefined
    }
  }
  let prev = read(s())
  let last = -Infinity
  let saved = false // this page saved a run: pagehide marks it closed
  let mark: Pick<Run, 'error' | 'unsent'> = {}
  const save = (now: number, end: Run['end'] = 'unclosed') => {
    const r: Run = {
      ...snap(rings, now),
      at: now,
      playback: playback(),
      end,
      ...mark,
    }
    write(s(), r)
    saved = true
    last = now
    return r
  }
  return {
    /** A playback starts: its own error and send state. */
    start: () => void (mark = {}),
    /** Every sample: saves at most every SAVE_MS. */
    tick: (now: number) => void (now - last >= SAVE_MS && save(now)),
    /** A fatal playback error: saved at once, with what led to it. */
    fatal(error: string, now: number) {
      mark.error = error
      save(now)
    },
    /** A report couldn't be sent: it goes out as the next report's previous run.
     * ponytail: kept in this page and in storage until the next playback's first
     * save there; a reload after that loses it. */
    unsent(now: number) {
      mark.unsent = true
      prev = { ...save(now), end: 'running' }
    },
    /** pagehide: a closed or reloaded page, not a crash. */
    closed: (now: number) => void (saved && save(now, 'closed')),
    /** The previous run for a report sent at now, if fresh. */
    previous: (now: number) =>
      prev && now - prev.at <= FRESH_MS ? prev : undefined,
    /** A report with run in it went out: the next one leaves it out. */
    sent(run: Run | undefined) {
      if (!run || run !== prev) return
      prev = undefined
      if (run.end === 'running') mark.unsent = undefined // a retry went out
      if (read(s())?.at === run.at)
        try {
          s()?.removeItem(KEY)
        } catch (e) {
          storageFailed('write', KEY, e)
        }
    },
  }
}
