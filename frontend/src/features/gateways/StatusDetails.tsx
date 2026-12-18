import { useState } from 'react'
import {
  readCache,
  useGatewayStatus,
  type Gateway,
  type GatewayStatus,
} from './api'
import { toAppError } from '../../shared/errors'
import { detailsMessage } from './list'
import { loadHints, loadLine } from './host'
import { RelaySetting } from './RelaySetting'
import { Tile } from '../../shared/Tile'
import { locale, t } from '../../shared/i18n'

const tokenText = {
  ok: t('gateways.tokenOk'),
  // "Connect Jellyfin" names the local gateway page's button: English there.
  missing: t('gateways.tokenMissing'),
}

// Liveness from the heartbeat (works unpaired); the details from the gateway API
// over the tunnel, which needs this browser paired. manage: the relay switch.
export function StatusDetails({ g, manage }: { g: Gateway; manage: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <Tile title={t('gateways.status')} onOpen={setOpen}>
      <ul>
        <li>
          {t('gateways.id')} <code>{g.id}</code>
        </li>
        <li>
          {t('gateways.streamiq', {
            state:
              g.online && g.lastSeenAt
                ? t('gateways.connected', {
                    time: new Date(g.lastSeenAt).toLocaleTimeString(locale),
                  })
                : t('gateways.notConnected'),
          })}
        </li>
        <li>
          {t('gateways.version', {
            version: g.version ?? t('gateways.unknown'),
          })}
        </li>
        {g.lanUrl && (
          <li>
            <a href={g.lanUrl} target="_blank" rel="noreferrer">
              {t('gateways.localPage')}
            </a>{' '}
            {t('gateways.onHomeNetwork')}
          </li>
        )}
        {open && <Details g={g} />}
      </ul>
      <h3>{t('gateways.connection')}</h3>
      <RelaySetting g={g} manage={manage} />
    </Tile>
  )
}

const transcodingText: Record<string, string> = {
  nvenc: 'GPU (nvenc)',
  qsv: 'GPU (qsv)',
  none: 'CPU',
  unmanaged: t('gateways.unmanaged'),
}

// The gateway's shared tunnel session while online, released once the
// status is in, asked again for the live load (nextAsk); offline, the cached
// last response, dated.
function Details({ g }: { g: Gateway }) {
  const q = useGatewayStatus(g.id, g.online)
  // An error hides the last reading: one that can't be refreshed would pass for live.
  const s = q.isError ? null : q.data
  const msg = q.isError
    ? detailsMessage(toAppError(q.error))
    : t('gateways.checkingLower')

  if (!g.online) {
    const c = readCache(g.id)
    if (!c) return <li>{t('gateways.detailsNone')}</li>
    return (
      <>
        <li>
          {t('gateways.offlineAsOf', {
            at: new Date(c.at).toLocaleString(locale),
          })}
        </li>
        <StatusLines s={c.s} />
      </>
    )
  }
  return s ? <StatusLines s={s} /> : <li>{t('gateways.details', { msg })}</li>
}

// oxlint-disable-next-line complexity -- render branching
function StatusLines({ s }: { s: GatewayStatus }) {
  const jf = s.jellyfin
  return (
    <>
      {(s.os || s.startedAt) && (
        <li>
          {s.os && `${s.os}/${s.arch ?? '?'}`}
          {s.os && s.startedAt && ' · '}
          {s.startedAt &&
            t('gateways.runningSince', {
              at: new Date(s.startedAt).toLocaleString(locale),
            })}
        </li>
      )}
      <li>
        {t('gateways.jellyfin', {
          state: !jf
            ? t('gateways.unknown')
            : !jf.reachable
              ? t('gateways.notReachable')
              : t('gateways.reachable', { version: jf.version ?? '?' }),
        })}
        {jf?.untested && <b> · {t('gateways.untested')}</b>}
        {jf?.token && ` · ${tokenText[jf.token]}`}
      </li>
      {jf?.offline && (
        <li>
          {jf.offline === 'enforced'
            ? t('gateways.offlineEnforced')
            : t('gateways.lookupsAllowed')}
        </li>
      )}
      <li>
        {t('gateways.sessions', {
          clients: s.pairedClients ?? '?',
          sessions: s.activeSessions ?? '?',
        })}
      </li>
      {s.transcoding && (
        <li>
          {t('gateways.transcoding', {
            how: transcodingText[s.transcoding] ?? s.transcoding,
          })}
        </li>
      )}
      <Load s={s} />
    </>
  )
}

function Load({ s }: { s: GatewayStatus }) {
  const line = loadLine(s.host)
  if (!line) return null
  return (
    <li>
      {line}
      {loadHints(s.host).map((h) => (
        <b key={h}> · {h}</b>
      ))}
    </li>
  )
}
