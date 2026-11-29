import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  WINDOW_MS,
  ahead,
  identity,
  memoryLine,
  keep,
  lag,
  requestLine,
  sampleLine,
  scrub,
  send,
  text,
  type Identity,
} from './problem.ts'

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

test('ahead: seconds buffered past the playhead, in the range that holds it', () => {
  const r = (...p: [number, number][]) => ({
    length: p.length,
    start: (i: number) => p[i][0],
    end: (i: number) => p[i][1],
  })
  assert.equal(ahead(r([0, 10], [20, 50]), 25), 25)
  assert.equal(ahead(r([20, 50]), 19.8), 30.2) // just before the range: in it
  assert.equal(ahead(r([0, 10]), 12), 0)
  assert.equal(ahead(r(), 3), 0)
})

const me: Identity = {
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
  },
  diagnostics: 'on, open',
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
    'build: 302c920b1234',
    'browser: Mozilla/5.0 (Linux; Android 9) TV Bro',
    'screen: 1920x1080 @1x, window 1920x1080',
    'codecs: h264 high · hevc',
    'settings: quality Source · compatible mode off · data saver Automatic (on) · raw on · TV mode on',
    'diagnostics: on, open',
    'network: cellular · effective 4g · save-data',
    'memory: JS heap 34 of 4096 MB · device 2 GB',
    'page: /gateways/g1/play/x',
  ])
  assert.equal(identity({ ...me, network: undefined })[7], 'network: not told')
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

test('lines: a sample and a request still in flight', () => {
  const s = sampleLine({
    at: 0,
    t: 12.34,
    dropped: 3,
    total: 900,
    lagMs: 240,
    ahead: 8.25,
    ready: 4,
    inFlight: 2,
  })
  assert.match(
    s,
    / t=12\.3 dropped=3\/900 lag=240ms ahead=8\.3s ready=4 inflight=2$/,
  )
  assert.match(requestLine({ at: 0, path: '/a' }), / \/a in flight$/)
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
