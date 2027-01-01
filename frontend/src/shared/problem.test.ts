import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  WINDOW_MS,
  around,
  duration,
  identity,
  iso,
  memoryLine,
  keep,
  lag,
  requestLine,
  requestLines,
  sampleLines,
  scrub,
  send,
  text,
  totalsLine,
  type Identity,
  type Sample,
} from './problem.ts'
import { locale } from './i18n.ts'

test('the ring keeps the last 5 minutes: older entries fall out', () => {
  const a: { at: number }[] = []
  for (let s = 0; s <= 600; s += 2) keep(a, { at: s * 1000 })
  assert.equal(a[0].at, 600_000 - WINDOW_MS)
  assert.equal(a.length, 151) // 5 min of samples every 2 s, both ends included
  const capped: { at: number }[] = []
  for (let i = 0; i < 10; i++) keep(capped, { at: i }, 3)
  assert.deepEqual(
    capped.map((x) => x.at),
    [7, 8, 9],
  )
})

test('lag: how late the timer fired, 0 while the page is hidden', () => {
  assert.equal(lag(340.4, false), 340)
  assert.equal(lag(-3, false), 0)
  assert.equal(lag(9000, true), 0)
})

test('around: the buffered range that holds the playhead', () => {
  const r = (...p: [number, number][]) => ({
    length: p.length,
    start: (i: number) => p[i][0],
    end: (i: number) => p[i][1],
  })
  assert.deepEqual(around(r([0, 10], [20, 50]), 25), [20, 50])
  assert.deepEqual(around(r([20, 50]), 19.8), [20, 50]) // just before the range: in it
  assert.equal(around(r([0, 10]), 12), undefined)
  assert.deepEqual(around(r([0, 30]), 30), [0, 30]) // stalled at its end: 0 s ahead
  assert.deepEqual(around(r([0, 10], [10.2, 20]), 10), [10.2, 20])
  assert.equal(around(r(), 3), undefined)
})

const me: Identity = {
  at: new Date(2026, 10, 30, 9, 5, 7),
  totals: { uptimeMs: 3_723_000 },
  build: '302c920b1234',
  browser: 'Mozilla/5.0 (Linux; Android 9) TV Bro',
  screen: '1920x1080 @1x, window 1920x1080',
  codecs: 'h264 high · hevc',
  settings: {
    quality: 'Source',
    compatible: false,
    dataSaver: 'Automatic',
    saving: true,
    raw: true,
    tv: true,
    untrusted: true,
  },
  diagnostics: 'on, open',
  forced: 'untrusted network (Settings)',
  network: { type: 'cellular', effectiveType: '4g', saveData: true },
  memory: {
    heap: { usedJSHeapSize: 34.4 * 2 ** 20, jsHeapSizeLimit: 4096 * 2 ** 20 },
    deviceGB: 2,
  },
  page: '/gateways/g1/play/x?t=1',
}

test('every report starts with the identity block', () => {
  assert.deepEqual(identity(me), [
    'StreamIQ problem report',
    `time: ${iso(me.at)}`,
    'totals: page up 1h 2m 3s · no tunnel',
    'build: 302c920b1234',
    'browser: Mozilla/5.0 (Linux; Android 9) TV Bro',
    'screen: 1920x1080 @1x, window 1920x1080',
    'codecs: h264 high · hevc',
    'settings: quality Source · compatible mode off · data saver Automatic (on) · raw on · TV mode on · untrusted network on',
    'diagnostics: on, open',
    'relay forced: untrusted network (Settings)',
    'network: cellular · effective 4g · save-data',
    'memory: JS heap 34 of 4096 MB · device 2 GB',
    'page: /gateways/g1/play/x',
  ])
  assert.equal(identity({ ...me, network: undefined })[10], 'network: not told')
})

test('the memory line says what the browser tells, `not told` for none', () => {
  assert.equal(memoryLine({}), 'memory: not told')
  assert.equal(memoryLine({ deviceGB: 0.5 }), 'memory: device 0.5 GB')
  assert.equal(
    memoryLine({
      heap: { usedJSHeapSize: 10 * 2 ** 20, jsHeapSizeLimit: 2 ** 31 },
    }),
    'memory: JS heap 10 of 2048 MB',
  )
})

test('a report holds no credentials or email: paths go without their query', () => {
  assert.equal(
    scrub(
      'GET /Videos/abc/main.m3u8?api_key=SECRET&x=1 failed; https://h.invalid/a?token=T ok; me@example.com',
    ),
    'GET /Videos/abc/main.m3u8 failed; https://h.invalid/a ok; <email>',
  )
  const t = text(
    ['page: /x?code=1'],
    [
      {
        title: 'tunnel requests',
        lines: [
          requestLine({
            at: 0,
            path: '/Items/1?api_key=SECRET',
            ms: 12,
            result: 'HTTP 200',
          }),
        ],
      },
    ],
  )
  assert.doesNotMatch(t, /SECRET|code=1/)
  assert.match(t, /\/Items\/1 12 ms HTTP 200/)
})

test('iso: local time with its UTC offset, the same instant', () => {
  const d = new Date(2026, 10, 30, 9, 5, 7)
  const s = iso(d)
  assert.match(s, /^2026-11-30T09:05:07[+-]\d\d:\d\d$/)
  assert.equal(Date.parse(s), d.getTime())
})

test('totals: uptime, the tunnel counts and the heap where told', () => {
  assert.equal(duration(59_400), '59s')
  assert.equal(duration(3_600_000), '1h 0m 0s')
  assert.equal(
    totalsLine({
      uptimeMs: 754_000,
      tunnel: { ageMs: 61_000, requests: 1532, failed: 3 },
      heap: { usedJSHeapSize: 120 * 2 ** 20, jsHeapSizeLimit: 2 ** 31 },
    }),
    'totals: page up 12m 34s · tunnel up 1m 1s, 1532 requests, 3 failed · JS heap 120 of 2048 MB',
  )
})

const smp = (s: Partial<Sample>): Sample => ({
  at: 0,
  t: 12.34,
  dropped: 0,
  total: 0,
  lagMs: 240,
  ready: 4,
  inFlight: 2,
  ...s,
})

test('sample lines: frames since the sample before, and the buffered range', () => {
  const [a, b, c] = sampleLines([
    smp({ dropped: 3, total: 900, buf: [4, 20.25] }),
    smp({ dropped: 5, total: 960, received: 4_513_523 }),
    smp({ dropped: 0, total: 30 }), // a new load: the element counts from 0
  ])
  assert.match(
    a,
    / t=12\.3 shown=897 dropped=3 \(since load\) lag=240ms buffered=4\.0-20\.3 \(7\.9s ahead\) ready=4 inflight=2$/,
  )
  assert.match(
    b,
    / shown=58 dropped=2 lag=240ms buffered=none ready=4 inflight=2 received=4514kB$/,
  )
  assert.match(c, / shown=30 dropped=0 \(since load\) /)
})

test('request lines: in flight, bytes', () => {
  assert.match(requestLine({ at: 0, path: '/a' }), / \/a in flight$/)
  assert.match(
    requestLine({
      at: 0,
      path: '/a',
      ms: 40,
      result: 'HTTP 206',
      bytes: 48213,
    }),
    / \/a 40 ms HTTP 206 48213 B$/,
  )
})

test('request lines: a run of screen posts is one line, a failed one stands alone', () => {
  const post = (s: number, ms: number, result = 'HTTP 204') => ({
    at: s * 1000,
    path: '/streamiq/screen/state',
    ms,
    result,
  })
  const at = (s: number) => new Date(s * 1000).toLocaleTimeString(locale)
  const lines = requestLines([
    post(0, 10),
    { at: 500, path: '/seg1.ts', ms: 90, result: 'HTTP 200', bytes: 7 },
    post(1, 85),
    post(2, 12),
    post(3, 0, 'closed before response'),
    post(4, 11),
    post(5, 13),
    post(15, 12), // steady playback: every 10 s
    post(31, 9), // a pause: a new run
  ])
  assert.deepEqual(lines, [
    `${at(0)} /streamiq/screen/state x3 until ${at(2)}, slowest 85 ms`,
    `${at(0.5)} /seg1.ts 90 ms HTTP 200 7 B`,
    `${at(3)} /streamiq/screen/state 0 ms closed before response`,
    `${at(4)} /streamiq/screen/state x3 until ${at(15)}, slowest 13 ms`,
    `${at(31)} /streamiq/screen/state 9 ms HTTP 204`,
  ])
})

test('text: head, then each part; over the limit the longest part loses its oldest', () => {
  const lines = (n: number, w: string) =>
    Array.from({ length: n }, (_, i) => `${w}${i}`.padEnd(50, '.'))
  const small = text(['head'], [{ title: 'events', lines: ['a', 'b'] }])
  assert.equal(small, 'head\n\nevents (2):\na\nb')
  const t = text(
    ['head'],
    [
      { title: 'samples', lines: lines(100, 's') },
      { title: 'events', lines: lines(10, 'e') },
    ],
    3000,
  )
  assert.ok(new TextEncoder().encode(JSON.stringify(t)).length <= 3000)
  assert.match(t, /samples \(\d+, \d+ older cut to fit\):/)
  assert.match(t, /s99\./) // the newest stay
  assert.doesNotMatch(t, /s0\./)
  assert.match(t, /events \(10\):\ne0/)
})

test('send: an older gateway without the endpoint is one event, never a throw', async () => {
  const log: string[] = []
  const r = await send(
    () => Promise.reject(new Error('tunnel: HTTP 404 /streamiq/reports')),
    (m) => log.push(m),
  )
  assert.equal(r, "Couldn't send")
  assert.deepEqual(log, [
    'problem report: not sent: tunnel: HTTP 404 /streamiq/reports',
  ])
  assert.equal(
    await send(
      () => Promise.resolve(),
      (m) => log.push(m),
    ),
    'Sent',
  )
  assert.equal(log.length, 1)
})

test('text: a short event part goes before a longer sample part, then the samples', () => {
  const parts = [
    { title: 'samples', lines: Array.from({ length: 30 }, (_, i) => `s${i}`) },
    { title: 'events', lines: ['e0', 'e1'.padEnd(300, '.')], cutFirst: true },
  ]
  assert.match(
    text([], parts, 200),
    /samples \(30\):\n[\s\S]*events \(0, 2 older/,
  )
  assert.match(text([], parts, 100), /samples \(\d+, \d+ older[\s\S]*\ns29\n/)
})

test('scrub: addresses go in every form, versions and times stay', () => {
  assert.equal(
    scrub('udp/192.168.1.2:5000 ::1 2001:db8:1:: [fe80::1]:80 1:2:3:4:5:6:7:8'),
    '<ip>:5000 <ip> <ip> [<ip>]:80 <ip>'.replace('<ip>', 'udp/<ip>'),
  )
  for (const s of ['browser: X Chrome/120.0.0.0', 'time: 09:05:07+01:00'])
    assert.equal(scrub(s), s)
})
