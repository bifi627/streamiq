// The event lines around playback: pages, the API, tunnels, the browser itself.
import { AppError } from './errors.ts'
import { errorName } from './stored.ts'

/** Without query and hash: a search text or an invite token rides there. */
const pathOf = (url: string) => url.split(/[?#]/)[0]

export const pageLine = (path: string) => `page: ${pathOf(path)}`

/** A failed API request: its status, else the error's kind. */
export function apiLine(method: string | undefined, path: string, e: unknown) {
  const why =
    e instanceof AppError
      ? e.context.status
        ? `HTTP ${e.context.status}`
        : e.kind
      : ((e as { code?: string } | null)?.code ?? errorName(e)) // Firebase: auth/…
  return `api: ${method ?? 'GET'} ${pathOf(path)} failed: ${why}`
}

/** Why a tunnel didn't open. A pin mismatch's detail quotes both identities. */
export function tunnelLine(gatewayId: string, e: unknown) {
  const kind = e instanceof AppError ? e.kind : errorName(e)
  const detail =
    kind !== 'pin-mismatch' && e instanceof Error ? `: ${e.message}` : ''
  return `tunnel to ${gatewayId} not opened: ${kind}${detail}`
}

/** Logs the browser going online / offline and the page hidden / visible. */
export function watchBrowser(
  win: EventTarget,
  doc: EventTarget & { hidden: boolean },
  log: (line: string) => void,
) {
  for (const type of ['online', 'offline'])
    win.addEventListener(type, () => log(`browser: ${type}`))
  doc.addEventListener('visibilitychange', () =>
    log(`page ${doc.hidden ? 'hidden' : 'visible'}`),
  )
}
