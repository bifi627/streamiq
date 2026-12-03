import { test } from 'node:test'
import assert from 'node:assert/strict'
import { logLine, zone } from './logLine.ts'
import { locale } from '../../shared/i18n.ts'

const at = '2026-11-30T18:40:25.123456789Z'
const local = new Date(at).toLocaleTimeString(locale, {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  fractionalSecondDigits: 3,
})

test('a record reads compact: local time, level, msg', () => {
  assert.equal(
    logLine(
      `{"time":"${at}","level":"INFO","msg":"gateway: tunnel -> 204","session":"s1"}`,
    ),
    `${local} INFO gateway: tunnel -> 204 session=s1`,
  )
})

test('a field the msg already shows is not repeated (#1106)', () => {
  assert.equal(
    logLine(
      `{"time":"${at}","level":"INFO","msg":"gateway: tunnel GET /videos/a/hls1/main/287.mp4 -> 206 366 ms 5999050 B","session":"s1","method":"GET","path":"/videos/a/hls1/main/287.mp4","status":206,"ms":366,"bytes":5999050}`,
    ),
    `${local} INFO gateway: tunnel GET /videos/a/hls1/main/287.mp4 -> 206 366 ms 5999050 B session=s1`,
  )
  assert.equal(
    logLine(
      `{"time":"${at}","level":"WARN","msg":"gateway: tunnel GET /x: refused","session":"s1","method":"GET","path":"/x"}`,
    ),
    `${local} WARN gateway: tunnel GET /x: refused session=s1`,
  )
})

test("every other field follows as key=value: an error's detail stays", () => {
  assert.equal(
    logLine(
      `{"time":"${at}","level":"ERROR","msg":"gateway: Jellyfin setup failed","err":"dial tcp 192.168.1.5:8096: refused","n":3,"ok":true}`,
    ),
    `${local} ERROR gateway: Jellyfin setup failed err="dial tcp 192.168.1.5:8096: refused" n=3 ok=true`,
  )
})

test('a line that is no record comes back as it is', () => {
  for (const raw of [
    'panic: runtime error',
    '{"time":',
    '[1,2]',
    'null',
    '{"msg":"no time"}',
    '{"time":"soon","msg":"x"}',
  ])
    assert.equal(logLine(raw), raw)
})

test("the lines' clock is named: the reader's UTC offset at that time", () => {
  const z = zone(at)
  assert.match(z, /^UTC[+-]\d\d:\d\d$/)
  const [h, m] = z.slice(4).split(':').map(Number)
  const east = (z[3] === '-' ? -1 : 1) * (h * 60 + m)
  assert.equal(east, 0 - new Date(at).getTimezoneOffset()) // 0 - 0 is +0, not -0
})
