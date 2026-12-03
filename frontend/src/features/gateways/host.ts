import { bytes } from '../activity/tunnels.ts'
import type { Load as HostLoad } from '../../generated/host.ts'
import { locale, t } from '../../shared/i18n.ts'

export type { HostLoad }

const pct = new Intl.NumberFormat(locale, {
  style: 'percent',
  maximumFractionDigits: 0,
})

const LOW_DISK = 5e9

// When to ask for the status again (ms; the gateway samples the CPU every
// 10 s), null = stop: a failed ask is not retried, each retry would open a
// new tunnel. Reopening Status asks again.
export const nextAsk = (ok: boolean): number | null => (ok ? 10_000 : null)

// The gateway card's "Load" line; null = no line (older gateway, or nothing measured).
export function loadLine(h: HostLoad | undefined): string | null {
  if (!h) return null
  const parts = [
    h.cpu !== undefined &&
      t('gateways.loadCpu', { pct: pct.format(h.cpu / 100) }),
    h.memory &&
      t('gateways.loadMemory', {
        used: bytes(h.memory.used),
        total: bytes(h.memory.total),
      }),
    h.disk && t('gateways.loadDisk', { free: bytes(h.disk.free) }),
  ].filter((p) => p)
  return parts.length ? t('gateways.load', { parts: parts.join(' · ') }) : null
}

export function loadHints(h: HostLoad | undefined): string[] {
  const hints = []
  // Rounded like the Load line: "CPU 90 %" always comes with the hint.
  if (h?.cpu !== undefined && Math.round(h.cpu) >= 90)
    hints.push(t('gateways.busy'))
  if (h?.disk && h.disk.free < LOW_DISK) hints.push(t('gateways.lowDisk'))
  return hints
}
