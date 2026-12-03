// The privacy badge's look per route.
import type { Route } from '../gateways/connection'
import { t } from '../../shared/i18n.ts'

// Path icons, 24×24: each draws the route. A dot is a circle of radius 2.
const dot = (x: number, y: number) =>
  `M${x - 2} ${y}a2 2 0 1 0 4 0a2 2 0 1 0-4 0`
const ends = (y: number) => dot(4, y) + dot(20, y)
// Past tense: the tunnel keeps it after the toggle goes off, until it reconnects.
const forced = (tls: boolean, relayed: string) => ({
  label: t('route.forced'),
  // the relay path, pinned
  icon: ends(16) + 'M5.3 14.5 9 9.7M15 9.7l3.7 4.8M12 3v6M9 3h6M10 9h4',
  explain: t(tls ? 'route.forcedTlsExplain' : 'route.forcedExplain', {
    relayed,
  }),
})

// Untrusted network (Settings): named apart from a diagnostic Force relay.
const untrusted = (relayed: string) => ({
  label: t('route.untrusted'),
  // the relay path under a padlock
  icon:
    ends(16) +
    'M5.3 14.5 9 10M15 10l3.7 4.5M9 6h6v5H9zM10.5 6V4.5a1.5 1.5 0 0 1 3 0V6',
  explain: t('route.untrustedExplain', { relayed }),
})

/** The badge's label, icon path and explanation; relayed: the MB part or ''. */
export function look(route: Route, relayed: string) {
  switch (route) {
    case 'lan':
      return {
        label: t('route.lan'),
        // house with Wi-Fi
        icon: 'M3 11l9-7 9 7M5 10v10h14V10M9 15a4 4 0 0 1 6 0M11.99 18h.01',
        explain: t('route.lanExplain'),
      }
    case 'direct':
      return {
        label: t('route.direct'),
        icon: ends(12) + 'M6 12h12',
        explain: t('route.directExplain'),
      }
    case 'relay':
      return {
        label: t('route.relay'),
        // through a middle node
        icon: ends(16) + dot(12, 6) + 'M5.3 14.5 10.7 7.5M13.3 7.5l5.4 7',
        explain: t('route.relayExplain', { relayed }),
      }
    case 'forced':
    case 'forcedTls':
      return forced(route === 'forcedTls', relayed)
    case 'untrusted':
      return untrusted(relayed)
  }
}
