import type { Report } from '../../generated/history'
import { logLine, zone } from './logLine.ts'
import { locale, t, tn } from '../../shared/i18n.ts'

// Activity's problem reports: each gateway's, as it keeps them (newest 20, 30 days).

/** One gateway's reports; a gateway without any isn't listed. */
/** name: null for a gateway never named (each view says so in its own words). */
export type GatewayReports = {
  id: string
  name: string | null
  reports: Report[]
}

/** An admin's Activity reads the household's. */
export const reportsPath = (admin: boolean) =>
  admin ? '/streamiq/reports?scope=household' : '/streamiq/reports'

/** One report whole, under the list's rules. */
export const reportPath = (admin: boolean, id: string) =>
  `${reportsPath(admin)}${admin ? '&' : '?'}id=${encodeURIComponent(id)}`

/** A row's sizes: "12 KB · 480 log lines". */
export function reportSize(r: Report) {
  const kb = Math.max(1, Math.round((r.textBytes ?? 0) / 1024))
  const n = r.logLines ?? 0
  return [`${kb.toLocaleString(locale)} KB`, n && tn('activity.logLines', n)]
    .filter(Boolean)
    .join(' · ')
}

/** The gateways that have reports, in the given order. */
export const withReports = (gs: GatewayReports[]) =>
  gs.filter((g) => g.reports.length)

export const reportWhen = (r: Report) =>
  new Date(r.at).toLocaleString(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })

const KINDS: Record<string, string> = {
  playback: t('activity.usePlayback'),
  diagnostics: t('activity.useDiagnostics'),
}
export const kind = (r: Report) => KINDS[r.kind] ?? r.kind

// Below: the report's own text, English like the rest of it (logs, diagnostics).

const ROUTES: Record<string, string> = {
  relay: 'relayed',
  lan: 'direct (LAN)',
  direct: 'direct',
}

const pct = (n: number | null) => (n === null ? '?' : `${Math.round(n)} %`)

/** The gateway's side of a report: what Copy puts before the text. */
export function gatewaySide(r: Report, gateway: string | null) {
  const h = r.health
  return [
    `gateway: ${gateway ?? 'unnamed'} ${r.gatewayVersion || '?'}`,
    `received: ${new Date(r.at).toLocaleString(locale)} from ${r.device || 'an unnamed device'}`,
    `tunnel: ${r.tunnel || '?'} (${ROUTES[r.route] ?? (r.route || '?')})`,
    `health at receipt: Jellyfin ${h.jellyfinReachable ? `reachable ${h.jellyfinVersion ?? ''}`.trim() : 'unreachable'} · transcodes ${h.transcodes ?? '?'} · CPU ${pct(h.cpu)} · memory ${pct(h.memory)}`,
  ].join('\n')
}

/** The gateway's log lines for that device (an admin's only), compact; '' = none. */
export const gatewayLog = (r: Report) =>
  r.log?.length
    ? `gateway log (${r.log.length}, ${zone(r.at)}):\n${r.log.map(logLine).join('\n')}`
    : ''

/** Copy takes all: the gateway's side, the browser's text, then the gateway's log. */
export const copyable = (r: Report, gateway: string | null) =>
  [gatewaySide(r, gateway), r.text, gatewayLog(r)].filter(Boolean).join('\n\n')
