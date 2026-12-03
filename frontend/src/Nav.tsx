import { Link, useLocation } from '@tanstack/react-router'
import { arrowFocus } from './shared/focus'
import { TAB_TO, type Tab } from './shell'
import { t } from './shared/i18n'

// Inline SVG paths (24 × 24, stroked), no icon library.
const ICON: Record<Tab, string> = {
  gateways: 'M4 6h16v5H4zM4 13h16v5H4zM7 8.5h.01M7 15.5h.01',
  library: 'M8 5v14l11-7z',
  photos: 'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M15.5 9h.01',
  household: 'M3 11l9-7 9 7M5 10v10h14V10',
  settings:
    'M12 9a3 3 0 100 6 3 3 0 000-6zM19 12l2-1-2-4-2 1-2-1V5h-4v2l-2 1-2-1-2 4 2 1v2l-2 1 2 4 2-1 2 1v2h4v-2l2-1 2 1 2-4-2-1z',
}
const LABEL = {
  gateways: 'nav.gateways',
  library: 'nav.library',
  photos: 'nav.photos',
  household: 'nav.household',
  settings: 'nav.settings',
} as const satisfies Record<Tab, string>
// The main nav: in the top bar (desktop, TV), a bottom tab bar on a phone
// (index.css). Library is the main one; without a target it stays, disabled.
// Photos (only with a target, shell.ts tabs) is the gateway's /photos.
export function Nav({
  tabs,
  library,
}: {
  tabs: Tab[]
  library: string | null
}) {
  // Photos is under the gateway's route too: there, Library is not active.
  const onPhotos = /^\/g\/[^/]+\/photos/.test(useLocation().pathname)
  return (
    <nav className="nav" aria-label={t('nav.main')} onKeyDown={arrowFocus}>
      {tabs.map((tab) => {
        const inner = (
          <>
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <path d={ICON[tab]} />
            </svg>
            <span>{t(LABEL[tab])}</span>
          </>
        )
        if (tab === 'photos')
          return (
            library && (
              <Link
                key={tab}
                to="/g/$gatewayId/photos"
                params={{ gatewayId: library }}
              >
                {inner}
              </Link>
            )
          )
        if (tab !== 'library')
          return (
            <Link key={tab} to={TAB_TO[tab]}>
              {inner}
            </Link>
          )
        return library ? (
          <Link
            key={tab}
            className="lib"
            to="/g/$gatewayId"
            params={{ gatewayId: library }}
            activeOptions={{ exact: onPhotos }}
          >
            {inner}
          </Link>
        ) : (
          <a key={tab} className="lib" role="link" aria-disabled="true">
            {inner}
          </a>
        )
      })}
    </nav>
  )
}
