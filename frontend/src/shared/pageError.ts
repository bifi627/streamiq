// The diagnostics line of an uncaught error, a rejection or a failed load: where it
// came from, so a problem report from a TV says more than the message.

const STACK_LINES = 3 // a few lines per error keep a report far below its cap

const noQuery = (url: string) =>
  url.startsWith('data:') ? 'data:' : url.split('?')[0]

/** The first frames of err's stack ('' without one), joined on one line. */
export function stackHead(err: unknown): string {
  const s = (err as { stack?: unknown } | null | undefined)?.stack
  if (typeof s !== 'string') return ''
  const lines = s
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  // V8 starts with "Name: message", which the line already has; Firefox/Safari frames are "fn@url".
  const frames = lines.filter((l) => l.startsWith('at ') || l.includes('@'))
  return (frames.length ? frames : lines)
    .slice(0, STACK_LINES)
    .map(atForm)
    .join(' | ')
}

// "fn@url" as "fn (url)": a report's scrub would take "fn@host.tld…" for an email.
function atForm(frame: string) {
  const i = frame.indexOf('@')
  if (frame.startsWith('at ') || i < 0) return frame
  const url = frame.slice(i + 1)
  return i ? `${frame.slice(0, i)} (${url})` : url
}

export type PageError = {
  message: string
  filename?: string
  lineno?: number
  colno?: number
  error?: unknown
}

/** A script from another origin without CORS threw (on the webOS TV: the browser's own,
 * on every page change): the browser keeps everything but this text. Never our bundle,
 * whose scripts are same-origin. */
export const detailsHidden = (e: PageError) =>
  e.message === 'Script error.' &&
  !e.filename &&
  !e.lineno &&
  !stackHead(e.error)

/** The line of a window `error` event. */
export function errorLine(e: PageError): string {
  if (detailsHidden(e))
    return 'error: Script error. (details hidden by the browser)'
  const where =
    e.filename || e.lineno
      ? ` at ${noQuery(e.filename || '?')}:${e.lineno ?? 0}:${e.colno ?? 0}`
      : ''
  const stack = stackHead(e.error)
  return `error: ${e.message}${where}${stack && ` · ${stack}`}`
}

/** The line of an `unhandledrejection` event. */
export function rejectionLine(reason: unknown): string {
  const stack = stackHead(reason)
  return `unhandled: ${reason instanceof Error ? reason.message : String(reason)}${stack && ` · ${stack}`}`
}

/** The line of a script, stylesheet or image that failed to load; '' for any other target. */
export function loadFailedLine(target: {
  tagName?: string
  src?: string
  href?: string
}): string {
  const tag = target.tagName?.toLowerCase()
  const url =
    tag === 'link'
      ? target.href
      : tag === 'script' || tag === 'img'
        ? target.src
        : undefined
  return url ? `load failed: ${tag} ${noQuery(url)}` : ''
}
