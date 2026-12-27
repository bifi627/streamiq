import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_BYTES, text } from './problem.ts'
import { startupChoice } from './startup.ts'
import {
  healthLine,
  pairingLine,
  storedLines,
  type Checks,
} from './storageReport.ts'

const store = (o: Record<string, string>) => () => ({
  length: Object.keys(o).length,
  key: (i: number) => Object.keys(o)[i] ?? null,
  getItem: (k: string) => o[k] ?? null,
})
const NOW = 100 * 60_000
const denied = () => {
  throw new DOMException('no', 'SecurityError')
}
const hang = () => new Promise<never>(() => undefined)

const fine: Checks = {
  local: () => ({ setItem: () => undefined, removeItem: () => undefined }),
  indexedDB: () => Promise.resolve(),
  cache: () => Promise.resolve(),
  persisted: () => Promise.resolve(true),
  estimate: () => Promise.resolve({ usage: 3 * 2 ** 20, quota: 2 ** 30 }),
}

test('storage health: works, blocked, missing, hanging', async () => {
  assert.equal(
    await healthLine(fine),
    'storage: localStorage works · IndexedDB works · Cache API works · persistent yes · used 3 of 1024 MB',
  )
  assert.equal(
    await healthLine({ local: denied, indexedDB: denied }),
    'storage: localStorage failed (SecurityError) · IndexedDB failed (SecurityError) · Cache API not available · persistent not told · used not told',
  )
  assert.equal(
    await healthLine(
      {
        ...fine,
        indexedDB: hang,
        cache: hang,
        persisted: hang,
        estimate: hang,
      },
      10,
    ),
    'storage: localStorage works · IndexedDB no answer in 0.01 s · Cache API no answer in 0.01 s · persistent no answer in 0.01 s · used no answer in 0.01 s',
  )
})

test('pairing: yes / no only, a failing or hanging read is a line', async () => {
  const has = {
    key: () => Promise.resolve(true),
    pin: (id: string) => (id === 'c' ? hang() : Promise.resolve(id === 'a')),
  }
  assert.equal(
    await pairingLine(has, ['a', 'b', 'c'], 10),
    'pairing: client key yes · pin for a yes · pin for b no · pin for c no answer in 0.01 s',
  )
  assert.equal(
    await pairingLine(
      { key: () => Promise.reject(new TypeError('x')), pin: has.pin },
      [],
    ),
    'pairing: client key failed (TypeError)',
  )
})

test('stored values: the allowlist, readings of our gateways, the rest counted', () => {
  const [values, ...rest] = storedLines(
    store({
      'streamiq.lastGateway': 'a',
      'streamiq.settings.quality': 'Source',
      'streamiq.settings.autoplayOff': '1',
      'streamiq.settings.speedEvery': '1d',
      'streamiq.settings.language': 'de',
      'streamiq.settings.tv': 'junk',
      'streamiq.volume': '2.7755575615628914e-17',
      'streamiq.muted': '1',
      'streamiq.speed:a:direct:wifi': JSON.stringify({
        mbps: 85.34,
        at: NOW - 5 * 60_000,
      }),
      'streamiq.speed:foreign:relay:?': '12',
      'streamiq:jumpscares:x': '[]',
      'streamiq:jumpscares:y': '[]',
      'streamiq.new': '123',
      theirs: 'x',
    }),
    ['a'],
    NOW,
  )
  assert.equal(
    values,
    'stored values: settings.quality Source · settings.compatible unset · settings.raw unset · settings.untrusted unset · settings.autoplayOff 1 · settings.dataSaver unset · settings.speedEvery 1d · settings.tv invalid · settings.language de · debug unset · dock unset · relay unset · relayTls unset · activityAll unset · watchMin unset · volume 2.7755575615628914e-17 · muted 1',
  )
  assert.deepEqual(rest, [
    'stored throughput: a direct, wifi: 85.3 Mbps, 5 min old',
    'other stored entries: throughput 1 (32 chars) · jump scares 2 (46 chars) · other 1 (15 chars)',
  ])
  assert.deepEqual(storedLines(denied, [], NOW), [
    'stored values: unreadable (SecurityError)',
  ])
})

test('nothing private reaches a report, and its head survives the cut', async () => {
  const own = '11111111-1111-4111-8111-111111111111'
  const foreign = '22222222-2222-4222-8222-222222222222'
  const fp = 'ab'.repeat(32)
  const item = '0123456789abcdef0123456789abcdef'
  const secrets = [
    foreign,
    fp,
    item,
    'eyJhbGciOi.token.sig',
    'uid7Firebase',
    'JOINCODE',
    'inviteT0ken',
    'me@example.com',
    '192.168.1.23',
    '2001:db8::1:2',
    'the search text',
    'Their Household',
    'secretKeyName',
  ]
  const stored = storedLines(
    store({
      'streamiq.lastGateway': foreign,
      'streamiq.household.uid7Firebase': foreign,
      [`streamiq.gatewayStatus.${foreign}`]: 'Their Household 192.168.1.23',
      [`streamiq.wishes.dismissed.${foreign}`]: '["the search text"]',
      [`streamiq.speed:${foreign}:direct:?`]: '5',
      [`streamiq.speed:${own}:direct:JOINCODE`]: '5',
      [`streamiq:jumpscares:${item}`]: '[]',
      'streamiq.settings.quality': 'eyJhbGciOi.token.sig',
      'streamiq.volume': 'me@example.com',
      'streamiq.secretKeyName': fp,
      'firebase:authUser': 'eyJhbGciOi.token.sig',
    }),
    [own],
    NOW,
  )
  const s = startupChoice('/join?q=the search text#inviteT0ken', foreign)
  s.listed([{ id: own, name: 'NAS', online: true, lastSeenAt: null }])
  const head = [
    'browser: Chrome/120.0.0.0',
    ...s.lines(foreign, [own]),
    await healthLine(fine),
    ...stored,
    await pairingLine(
      { key: () => Promise.resolve(true), pin: () => Promise.resolve(true) },
      [own],
    ),
  ]
  const events = Array.from({ length: 2000 }, (_, i) =>
    `event ${i} `.padEnd(80, '.'),
  )
  events.push(
    `page: /g/${foreign}`,
    `GET /videos/${own.replaceAll('1', '3')}/main.m3u8`,
    `x: /join#inviteT0ken me@example.com 192.168.1.23:8096 [2001:db8::1:2] ${fp}`,
  )
  const samples = Array.from({ length: 50 }, (_, i) => `sample ${i}`)
  const t = text(
    head,
    [
      { title: 'samples', lines: samples },
      { title: 'events', lines: events, cutFirst: true },
      { title: 'tunnel requests', lines: ['GET /a'], cutFirst: true },
    ],
    MAX_BYTES,
    [own],
  )
  for (const x of secrets) assert.ok(!t.includes(x), x)
  assert.ok(
    new TextEncoder().encode(JSON.stringify({ text: t })).length <= 65_536,
  )
  assert.ok(t.startsWith(`browser: Chrome/120.0.0.0\nopened: /join\n`))
  for (const l of head.slice(3)) assert.ok(t.includes(l), l)
  assert.match(t, /\nsamples \(50\):\nsample 0\n/)
  assert.match(t, /\nevents \(\d+, \d+ older cut to fit\):\nevent [1-9]/)
  assert.match(
    t,
    new RegExp(
      `page: /g/<id>\\nGET /videos/3{8}-.*/main.m3u8\\nx: /join <email>`,
    ),
  )
})
