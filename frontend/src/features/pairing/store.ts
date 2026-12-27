// IndexedDB: this browser's client key (non-extractable CryptoKey — script on
// the page can use it but never read it out) and the gateway pins, per gateway id.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { fingerprint } from './crypto'
import { event } from '../../shared/diag'
import { storageFailed } from '../../shared/stored'

const db = new Promise<IDBDatabase>((resolve, reject) => {
  const r = indexedDB.open('streamiq', 1)
  r.onupgradeneeded = () => r.result.createObjectStore('kv')
  r.onsuccess = () => resolve(r.result)
  r.onerror = () => reject(r.error)
})

async function kv<T>(
  mode: IDBTransactionMode,
  key: string,
  f: (s: IDBObjectStore) => IDBRequest,
) {
  try {
    const s = (await db).transaction('kv', mode).objectStore('kv')
    return await new Promise<T>((resolve, reject) => {
      const r = f(s)
      r.onsuccess = () => resolve(r.result as T)
      r.onerror = () => reject(r.error)
    })
  } catch (e) {
    storageFailed(mode === 'readonly' ? 'read' : 'write', key, e)
    throw e
  }
}

/** A problem report's check: the database takes a write. */
export async function tryStore() {
  await kv('readwrite', 'probe', (s) => s.put(1, 'probe'))
  await kv('readwrite', 'probe', (s) => s.delete('probe'))
}

export type ClientKey = { privateKey: CryptoKey; spki: ArrayBuffer; fp: string }

const storedKey = () =>
  kv<ClientKey | undefined>('readonly', 'clientKey', (s) => s.get('clientKey'))
/** Whether this browser has a client key; never creates one. */
export const hasClientKey = async () => !!(await storedKey())

/** Created once per browser profile. Lost (site data cleared) = re-pair. */
export async function clientKey(): Promise<ClientKey> {
  const have = await storedKey()
  if (have) return have
  const k = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  )
  const spki = await crypto.subtle.exportKey('spki', k.publicKey)
  const key = { privateKey: k.privateKey, spki, fp: await fingerprint(spki) }
  await kv('readwrite', 'clientKey', (s) => s.put(key, 'clientKey'))
  return key
}

export const getPin = (gatewayId: string) =>
  kv<string | undefined>('readonly', 'pin:', (s) => s.get(`pin:${gatewayId}`))

/** Whether this browser holds a pin for the gateway (null while it's read; a
 * failed read = no). The setter is what this page found out (paired, removed,
 * refused): it updates every mounted user of the gateway's pin, the card and
 * its Pairing block alike. Read from IndexedDB again on the next mount. */
export function usePin(gatewayId: string) {
  const qc = useQueryClient()
  const key = ['pin', gatewayId]
  const { data } = useQuery({
    queryKey: key,
    queryFn: () =>
      getPin(gatewayId).then(
        (p) => !!p,
        () => false,
      ),
    gcTime: 0,
    staleTime: Infinity, // no refetch on focus: it would undo what the setter set
  })
  return [data ?? null, (v: boolean) => qc.setQueryData(key, v)] as const
}

export const setPin = (gatewayId: string, gatewayFp: string) =>
  kv('readwrite', 'pin:', (s) => s.put(gatewayFp, `pin:${gatewayId}`))

export const deletePin = (gatewayId: string) =>
  kv('readwrite', 'pin:', (s) => s.delete(`pin:${gatewayId}`))

/** Asks the browser not to evict our storage: best-effort storage can go
 * under disk pressure, and Safari drops it after 7 days without a visit; either
 * way the client key is gone and the browser must pair again. Called after a
 * pairing, not at key creation: Firefox prompts, and pairing is a deliberate act. */
export async function persistStorage() {
  const s = navigator.storage
  if (!s?.persist) return event('storage: persist() unsupported')
  if (await s.persisted()) return event('storage: already persistent')
  event(`storage: persist() ${(await s.persist()) ? 'granted' : 'denied'}`)
}
