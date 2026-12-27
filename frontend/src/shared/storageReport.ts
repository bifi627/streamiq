// A problem report's lines on storage: whether it works, the allowlisted values,
// a count of the rest, the pairing. Household admins read members' reports: a value
// is written only when its key is listed here and it looks like that key's.
import { toQuality } from '../features/player/profile.ts'
import { age, parseReading } from './speedPolicy.ts'
import { errorName, kindOf } from './stored.ts'

const is = (re: RegExp) => (v: string) => re.test(v)
const flag = is(/^[01]$/)
const number = is(/^\d{1,4}(\.\d{1,20})?(e-\d{1,3})?$/)

/** Every per-device setting and the volume: key after `streamiq.` → its valid values. */
const VALUES: Record<string, (v: string) => boolean> = {
  'settings.quality': (v) => toQuality(v) === v,
  'settings.compatible': flag,
  'settings.raw': flag,
  'settings.untrusted': flag,
  'settings.autoplayOff': flag,
  'settings.dataSaver': is(/^(on|off)$/),
  'settings.speedEvery': is(/^(30m|2h|1d|off)$/),
  'settings.tv': flag,
  'settings.language': is(/^(en|de)$/),
  debug: flag,
  dock: flag,
  relay: flag,
  relayTls: flag,
  activityAll: flag,
  watchMin: number,
  volume: number,
  muted: flag,
}

const SPEED = /^streamiq\.speed:(.+):(direct|relay):([a-z\d?]{1,12})$/

export type Entries = Pick<Storage, 'length' | 'key' | 'getItem'>

/** gateways: the active household's ids; a reading of any other is only counted. */
export function storedLines(
  store: () => Entries,
  gateways: string[],
  now: number,
): string[] {
  try {
    return readLines(store(), gateways, now)
  } catch (e) {
    return [`stored values: unreadable (${errorName(e)})`]
  }
}

function readLines(s: Entries, gateways: string[], now: number) {
  const values = Object.entries(VALUES).map(([k, valid]) => {
    const v = s.getItem(`streamiq.${k}`)
    return `${k} ${v === null ? 'unset' : valid(v) ? v : 'invalid'}`
  })
  const speeds: string[] = []
  const rest = new Map<string, { n: number; size: number }>()
  for (let i = 0; i < s.length; i++) {
    const key = s.key(i)
    if (!key?.startsWith('streamiq')) continue
    if (key === 'streamiq.lastGateway') continue // startup.ts names it
    if (Object.keys(VALUES).includes(key.slice('streamiq.'.length))) continue
    const value = s.getItem(key) ?? ''
    const [, id, route, type] = SPEED.exec(key) ?? []
    if (id && gateways.includes(id)) {
      const r = parseReading(value)
      speeds.push(
        `stored throughput: ${id} ${route}, ${type}: ${r ? `${r.mbps.toFixed(1)} Mbps, ${r.at ? age(now - r.at) : 'no time'}` : 'invalid'}`,
      )
      continue
    }
    const k = rest.get(kindOf(key)) ?? { n: 0, size: 0 }
    rest.set(kindOf(key), {
      n: k.n + 1,
      size: k.size + key.length + value.length,
    })
  }
  const counts = [...rest].map(
    ([k, { n, size }]) => `${k} ${n} (${size} chars)`,
  )
  return [
    `stored values: ${values.join(' · ')}`,
    ...speeds,
    `other stored entries: ${counts.join(' · ') || 'none'}`,
  ]
}

/** f's answer; its error or its silence after ms is an answer too. */
async function tried(f: () => string | Promise<string>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<string>((r) => {
    timer = setTimeout(() => r(`no answer in ${ms / 1000} s`), ms)
  })
  try {
    return await Promise.race([(async () => f())(), late])
  } catch (e) {
    return `failed (${errorName(e)})`
  } finally {
    clearTimeout(timer)
  }
}

const TRY_MS = 1000

/** What the checks touch; undefined where the browser doesn't have it. */
export type Checks = {
  local: () => Pick<Storage, 'setItem' | 'removeItem'>
  indexedDB: () => Promise<unknown>
  cache?: () => Promise<unknown>
  persisted?: () => Promise<boolean>
  estimate?: () => Promise<StorageEstimate>
}

const PROBE = 'streamiq.probe'
const mb = (b?: number) => (b === undefined ? '?' : Math.round(b / 2 ** 20))

/** Whether each storage takes a write, and what the browser says of its room. */
export async function healthLine(c: Checks, ms = TRY_MS) {
  const works = (f: () => Promise<unknown>) => async () => {
    await f()
    return 'works'
  }
  const told = await Promise.all([
    tried(() => {
      const s = c.local()
      s.setItem(PROBE, '1')
      s.removeItem(PROBE)
      return 'works'
    }, ms),
    tried(works(c.indexedDB), ms),
    c.cache ? tried(works(c.cache), ms) : 'not available',
    c.persisted
      ? tried(async () => ((await c.persisted?.()) ? 'yes' : 'no'), ms)
      : 'not told',
    c.estimate
      ? tried(async () => {
          const e = await c.estimate?.()
          return `${mb(e?.usage)} of ${mb(e?.quota)} MB`
        }, ms)
      : 'not told',
  ])
  const names = ['localStorage', 'IndexedDB', 'Cache API', 'persistent', 'used']
  return `storage: ${names.map((n, i) => `${n} ${told[i]}`).join(' · ')}`
}

/** Whether this browser has a client key, and a pin per gateway: never either's value. */
export async function pairingLine(
  has: { key: () => Promise<boolean>; pin: (id: string) => Promise<boolean> },
  gateways: string[],
  ms = TRY_MS,
) {
  const yes = (f: () => Promise<boolean>) =>
    tried(async () => ((await f()) ? 'yes' : 'no'), ms)
  const [key, ...pins] = await Promise.all([
    yes(has.key),
    ...gateways.map(
      async (id) => `pin for ${id} ${await yes(() => has.pin(id))}`,
    ),
  ])
  return `pairing: ${[`client key ${key}`, ...pins].join(' · ')}`
}
