import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  FRESH_MS,
  endedLine,
  previousParts,
  recorder,
  type Rings,
  type Run,
  type Store,
} from './previous.ts'
import { text } from './problem.ts'

function store() {
  const m = new Map<string, string>()
  const s: Store & { writes: number } = {
    writes: 0,
    getItem: (k) => m.get(k) ?? null,
    setItem(k, v) {
      s.writes++
      m.set(k, v)
    },
    removeItem: (k) => void m.delete(k),
  }
  return s
}
const rings = (): Rings => ({ events: [], reqs: [], samples: [] })
const sample = (at: number) => ({
  at,
  t: at / 1000,
  dropped: 0,
  total: 0,
  lagMs: 0,
  buf: [0, 5] as [number, number],
  ready: 4,
  inFlight: 1,
})

test('a playback is saved at most every 10 s, the rings as they were', () => {
  const s = store()
  const r = rings()
  const rec = recorder(
    () => s,
    r,
    () => 'item x',
  )
  rec.start()
  for (let at = 0; at <= 30_000; at += 2000) {
    r.samples.push(sample(at))
    rec.tick(at)
  }
  assert.equal(s.writes, 4) // at 0, 10, 20 and 30 s
  const next = recorder(
    () => s,
    rings(),
    () => '',
  )
  const run = must(next.previous(30_000))
  assert.equal(run.samples.length, 16)
  assert.equal(run.playback, 'item x')
  assert.equal(run.end, 'unclosed') // no pagehide: a crash, a hang, a power-off
})

test('how the previous run ended: closed, a crash, a failed send on this page', () => {
  const run: Run = { ...rings(), at: 0, playback: '', end: 'closed' }
  assert.equal(endedLine(run), 'ended: the page was closed or reloaded')
  assert.equal(
    endedLine({
      ...run,
      end: 'unclosed',
      error: 'playback error: fragLoadError',
    }),
    'ended: without closing the page (a crash, a hang or a power-off), after playback error: fragLoadError',
  )
  assert.equal(
    endedLine({ ...run, end: 'running', unsent: true }),
    "ended: not yet: this page; a report of it couldn't be sent",
  )
  // pagehide after a playback: closed; a page that played nothing saves nothing.
  const s = store()
  const rec = recorder(
    () => s,
    rings(),
    () => '',
  )
  rec.closed(1)
  assert.equal(s.writes, 0)
  rec.tick(2)
  rec.closed(3)
  assert.equal(
    recorder(
      () => s,
      rings(),
      () => '',
    ).previous(3)?.end,
    'closed',
  )
})

test('a fatal error saves at once, with the FATAL line and the failed requests', () => {
  const s = store()
  const r = rings()
  const rec = recorder(
    () => s,
    r,
    () => 'item x',
  )
  rec.start()
  rec.tick(1000)
  r.events.push({ at: 2000, line: 'hls FATAL: fragLoadError (tunnel closed)' })
  r.reqs.push({
    at: 1900,
    path: '/Videos/x/hls1/main/3.mp4',
    ms: 40,
    result: 'tunnel closed',
  })
  rec.fatal('playback error: fragLoadError', 2000) // inside the 10 s
  const run = must(
    recorder(
      () => s,
      rings(),
      () => '',
    ).previous(2000),
  )
  const t = text(['head'], previousParts(run))
  assert.match(
    t,
    /^head\n\nprevious run \(3\):\nended: without closing the page .*, after playback error: fragLoadError\n/,
  )
  assert.match(t, /\nprevious run: events \(1\):\n.* hls FATAL: fragLoadError/)
  assert.match(
    t,
    /\nprevious run: tunnel requests \(1\):\n.* \/Videos\/x\/hls1\/main\/3\.mp4 40 ms tunnel closed/,
  )
  // The next playback's saves keep no error of the last one.
  rec.start()
  rec.tick(20_000)
  assert.equal(
    recorder(
      () => s,
      rings(),
      () => '',
    ).previous(20_000)?.error,
    undefined,
  )
})

test('the previous run: only within 10 minutes, once sent gone, a failed send keeps it', () => {
  const s = store()
  const first = recorder(
    () => s,
    rings(),
    () => '',
  )
  first.tick(0)
  const rec = recorder(
    () => s,
    rings(),
    () => '',
  )
  assert.ok(rec.previous(FRESH_MS))
  assert.equal(rec.previous(FRESH_MS + 1), undefined)
  rec.sent(rec.previous(1))
  assert.equal(rec.previous(1), undefined)
  assert.equal(
    recorder(
      () => s,
      rings(),
      () => '',
    ).previous(1),
    undefined,
  )
  // A failed send: this page's next report and the next page's carry it.
  rec.tick(5)
  rec.unsent(6)
  assert.equal(rec.previous(7)?.end, 'running')
  assert.equal(rec.previous(7)?.unsent, true)
  rec.closed(8)
  const after = recorder(
    () => s,
    rings(),
    () => '',
  ).previous(9)
  assert.equal(after?.end, 'closed')
  assert.equal(after?.unsent, true)
  // A retry on the page that failed goes out: its later saves say nothing of it.
  rec.unsent(10)
  rec.sent(rec.previous(11))
  rec.closed(12)
  assert.equal(
    recorder(
      () => s,
      rings(),
      () => '',
    ).previous(13)?.unsent,
    undefined,
  )
})

test('storage that throws never breaks playback', () => {
  const bad: Store = {
    getItem: () => {
      throw new Error('denied')
    },
    setItem: () => {
      throw new Error('quota')
    },
    removeItem: () => {
      throw new Error('denied')
    },
  }
  const rec = recorder(
    () => bad,
    rings(),
    () => '',
  )
  rec.tick(0)
  rec.fatal('x', 1)
  rec.closed(2)
  const gone = recorder(
    () => {
      throw new Error('no storage')
    },
    rings(),
    () => '',
  )
  gone.tick(0)
  assert.equal(gone.previous(0), undefined)
})

function must<T>(x: T | undefined): T {
  assert.ok(x)
  return x
}
