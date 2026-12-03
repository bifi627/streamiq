import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { PageBar } from '../../shared/PageBar'
import { Chevron } from '../../shared/Chevron'
import { signOut } from '@firebase/auth'
import { auth } from '../../shared/firebase'
import { TvToggle } from '../tv/TvMode'
import { arrowFocus } from '../../shared/focus'
import { AliasSetting } from '../../shared/Alias'
import { DiagnosticsToggle } from '../diagnostics/Diagnostics'
import { DeleteAccount } from './DeleteAccount'
import {
  lastGateway,
  onLastGateway,
  onTv,
  setLastGateway,
  setUntrusted,
  tvOn,
  untrustedOn,
} from '../../shared/settings'
import {
  membershipLabel,
  switchHere,
  useHousehold,
} from '../households/household'
import { useGateways } from '../gateways/api'
import { gatewayName } from '../gateways/list'
import { libraryTarget } from '../../shell'
import { Picker } from './Picker'
import { tvPickers } from './switches'
import { LanguagePicker } from './Language'
import { t } from '../../shared/i18n'

// React's autoFocus skips links; a stable ref runs once, on mount.
const focus = (a: HTMLAnchorElement | null) => a?.focus()

// Settings overview: a row per category. More than 2 settings → its own page
// (ends in ›), else it expands in place (⌄).
export function Settings() {
  return (
    <section className="settings" onKeyDown={arrowFocus}>
      <PageBar title={t('settings.title')} />
      <Switches />
      {/* Its own card on top: found without reading the rest. */}
      <div className="card">
        <ul className="rows">
          <li>
            <LanguagePicker />
            <p className="muted">{t('settings.languageHint')}</p>
          </li>
        </ul>
      </div>
      <ul className="card categories">
        <li className="no-tv">
          <Link to="/settings/households">
            {t('settings.households')}
            <Chevron />
          </Link>
        </li>
        <Category
          name={t('settings.account')}
          detail={<span className="muted">{auth.currentUser?.email}</span>}
        >
          {auth.currentUser && (
            <li className="no-tv">
              <AliasSetting user={auth.currentUser} />
              <p className="muted">{t('settings.aliasHint')}</p>
            </li>
          )}
          <li>
            <button type="button" onClick={() => signOut(auth)}>
              {t('settings.signOut')}
            </button>
          </li>
          <DeleteAccountRow />
        </Category>
        <li>
          <Link to="/settings/playback" ref={focus}>
            {t('settings.playback')}
            <Chevron />
          </Link>
        </li>
        <Category name={t('settings.display')}>
          <li>
            <TvToggle />
            <p className="muted">{t('settings.tvHint')}</p>
          </li>
        </Category>
        <Category name={t('settings.network')}>
          <li>
            <UntrustedToggle />
            <p className="muted">{t('settings.untrustedHint')}</p>
          </li>
        </Category>
        <Category name={t('settings.diagnostics')}>
          <li>
            <DiagnosticsToggle />
            <p className="muted">{t('settings.diagnosticsHint')}</p>
          </li>
          <li>
            <Link to="/diagnostics">{t('settings.clientInfo')}</Link>
            <p className="muted">{t('settings.clientInfoHint')}</p>
          </li>
        </Category>
      </ul>
    </section>
  )
}

function DeleteAccountRow() {
  const [open, setOpen] = useState(false)
  return (
    <li className="no-tv">
      <button type="button" onClick={() => setOpen(true)}>
        {t('settings.deleteAccount')}
      </button>
      {open && <DeleteAccount onClose={() => setOpen(false)} />}
    </li>
  )
}

// Applies from the next tunnel (connect.ts reads it at each connect).
function UntrustedToggle() {
  const [on, setOn] = useState(untrustedOn)
  return (
    <label className="setting">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => {
          setUntrusted(e.target.checked)
          setOn(e.target.checked)
        }}
      />{' '}
      {t('settings.untrusted')}
    </label>
  )
}

// TV mode has no Household or Gateways page: which household it acts in and
// which gateway its Library tab opens are picked here, in a card of its own
// above the rest, open on load.
function Switches() {
  const tv = useSyncExternalStore(onTv, tvOn)
  const { me } = useHousehold()
  const gateways = useGateways().data ?? []
  const last = useSyncExternalStore(onLastGateway, lastGateway)
  const show = tvPickers(tv, me?.memberships.length ?? 0, gateways.length)
  if (!show.household && !show.gateway) return null
  return (
    <ul className="card categories">
      <Category name={t('settings.householdGateway')} open>
        {show.household && me && (
          <li>
            <Picker
              label={t('settings.household')}
              current={me.tenantId}
              choices={me.memberships.map((m) => ({
                id: m.id,
                text: membershipLabel(m),
              }))}
              pick={switchHere}
            />
          </li>
        )}
        {show.gateway && (
          <li>
            <Picker
              label={t('settings.gateway')}
              current={libraryTarget(undefined, last, gateways)}
              choices={gateways.map((g) => ({
                id: g.id,
                text: t(
                  g.online
                    ? 'settings.gatewayOnline'
                    : 'settings.gatewayOffline',
                  { name: gatewayName(g) },
                ),
              }))}
              pick={setLastGateway}
            />
          </li>
        )}
      </Category>
    </ul>
  )
}

// A category that expands in place; closed on load unless open.
function Category({
  name,
  detail,
  open,
  children,
}: {
  name: string
  detail?: ReactNode
  open?: boolean
  children: ReactNode
}) {
  return (
    <li>
      <details open={open}>
        <summary>
          {name}
          {detail}
          <Chevron />
        </summary>
        <ul className="rows">{children}</ul>
      </details>
    </li>
  )
}
