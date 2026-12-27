// localStorage access that never throws (private mode, blocked site data, a full
// disk) and says so once per kind of key. No imports: i18n.ts reads its language
// through it before diag.ts, which logs the failures, is loaded.

/** What a `streamiq` key holds, for logs and reports: the key itself can name an
 * item, a gateway or an account. First match wins. */
const KINDS: [string, string][] = [
  ['streamiq.settings.', 'settings'],
  ['streamiq.household.', 'active household'],
  ['streamiq.lastGateway', 'last gateway'],
  ['streamiq.gatewayStatus.', 'gateway status'],
  ['streamiq.wishes.dismissed.', 'dismissed wishes'],
  ['streamiq:jumpscares:', 'jump scares'],
  ['streamiq.speed:', 'throughput'],
  ['streamiq.previousRun', 'previous run'],
  ['streamiq.lastSample', 'last sample'],
  ['streamiq.notice', 'notice'],
  ['streamiq.volume', 'volume'],
  ['streamiq.muted', 'volume'],
  ['streamiq-art-', 'artwork cache'],
  ['clientKey', 'client key'],
  ['pin:', 'pin'],
  ['probe', 'storage check'],
]
export const kindOf = (key: string) =>
  KINDS.find(([prefix]) => key.startsWith(prefix))?.[1] ?? 'other'

/** An error's name only: a message can quote the value that failed (JSON.parse). */
export const errorName = (e: unknown) =>
  e instanceof Error ? e.name : typeof e

const failed = new Set<string>()
const early: string[] = []
let log: (line: string) => void = (line) => void early.push(line)

/** Logs a failed read or write, once per kind of key and page load. */
export function storageFailed(op: 'read' | 'write', key: string, e: unknown) {
  const kind = kindOf(key)
  if (failed.has(kind)) return
  failed.add(kind)
  log(`storage: ${op} failed: ${kind} (${errorName(e)})`)
}

/** Where the failures go from now on, with those from before. */
export function onStorageFailed(f: (line: string) => void) {
  log = f
  early.splice(0).forEach(f)
}

/** The stored value (null: none), or `blocked` when storage can't be read. */
export function readStored(key: string, blocked: string | null = null) {
  try {
    return localStorage.getItem(key)
  } catch (e) {
    storageFailed('read', key, e)
    return blocked
  }
}

/** Stores value, null removes it. A failed write keeps what was stored before. */
export function writeStored(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch (e) {
    storageFailed('write', key, e)
  }
}
