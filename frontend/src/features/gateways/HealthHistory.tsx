import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { toAppError } from '../../shared/errors'
import { getHealth, type Gateway } from './api'
import {
  dailyPeaks,
  historyGap,
  historyMessage,
  incidents,
  span,
  versionChanges,
  type HealthRow,
} from './health'
import { Tile } from '../../shared/Tile'
import { locale, t } from '../../shared/i18n'

const at = (ms: number) =>
  new Date(ms).toLocaleString(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
const pct = new Intl.NumberFormat(locale, {
  style: 'percent',
  maximumFractionDigits: 0,
})
const KIND = {
  jellyfin: t('gateways.jellyfinDown'),
  gap: t('gateways.noData'),
}

// The gateway's own health history, over the tunnel (paired, online). Asked
// only while open.
export function HealthHistory({ g, paired }: { g: Gateway; paired: boolean }) {
  const [open, setOpen] = useState(false)
  const gap = historyGap(g.online, paired)
  return (
    <Tile title={t('gateways.health')} onOpen={setOpen}>
      <p className="muted">{t('gateways.healthIntro')}</p>
      {open && (gap ? <p className="muted">{gap}</p> : <History g={g} />)}
    </Tile>
  )
}

function History({ g }: { g: Gateway }) {
  const q = useQuery({
    queryKey: ['gatewayHealth', g.id],
    queryFn: () => getHealth(g.id),
    retry: false, // each try opens a tunnel
    refetchOnWindowFocus: false,
  })
  if (q.isError)
    return <p role="alert">{historyMessage(toAppError(q.error))}</p>
  if (!q.data) return <p className="muted">{t('gateways.loadingDots')}</p>
  if (!q.data.length) return <p className="muted">{t('gateways.noHealth')}</p>
  // The fetch's time, not the render's: the rows don't move while the page polls.
  const now = q.dataUpdatedAt
  return (
    <>
      <Incidents rows={q.data} now={now} />
      <Versions rows={q.data} now={now} />
      <Peaks rows={q.data} now={now} />
    </>
  )
}

type Props = { rows: HealthRow[]; now: number }

function Incidents({ rows, now }: Props) {
  const list = incidents(rows, now)
  return (
    <>
      <h3>{t('gateways.incidents')}</h3>
      {list.length ? (
        <div className="table-scroll">
          <table aria-label={t('gateways.incidents')}>
            <thead>
              <tr>
                <th>{t('gateways.colWhat')}</th>
                <th>{t('gateways.colFrom')}</th>
                <th>{t('gateways.colTo')}</th>
                <th>{t('gateways.colDuration')}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((x) => (
                <tr key={`${x.kind}${x.from}`}>
                  <td>{KIND[x.kind]}</td>
                  <td>{at(x.from)}</td>
                  <td>{x.to === null ? t('gateways.stillGoing') : at(x.to)}</td>
                  <td>{span((x.to ?? now) - x.from)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">{t('gateways.noIncidents')}</p>
      )}
    </>
  )
}

function Versions({ rows, now }: Props) {
  const list = versionChanges(rows, now)
  return (
    <>
      <h3>{t('gateways.versions')}</h3>
      {list.length ? (
        <div className="table-scroll">
          <table aria-label={t('gateways.versionChanges')}>
            <thead>
              <tr>
                <th>{t('gateways.colWhen')}</th>
                <th>{t('gateways.colWhat')}</th>
                <th>{t('gateways.colFrom')}</th>
                <th>{t('gateways.colTo')}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((x) => (
                <tr key={`${x.what}${x.at}`}>
                  <td>{at(x.at)}</td>
                  <td>{x.what}</td>
                  <td>{x.from}</td>
                  <td>{x.to}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">{t('gateways.noVersionChanges')}</p>
      )}
    </>
  )
}

const num = (n: number | null) => (n === null ? '' : n.toLocaleString(locale))
const percent = (n: number | null) => (n === null ? '' : pct.format(n / 100))

function Peaks({ rows, now }: Props) {
  return (
    <>
      <h3>{t('gateways.dailyPeaks')}</h3>
      <div className="table-scroll">
        <table aria-label={t('gateways.dailyPeaks')}>
          <thead>
            <tr>
              <th>{t('gateways.colDay')}</th>
              <th>{t('gateways.colTunnels')}</th>
              <th>{t('gateways.colTranscodes')}</th>
              <th>{t('gateways.colCpu')}</th>
              <th>{t('gateways.colMemory')}</th>
            </tr>
          </thead>
          <tbody>
            {dailyPeaks(rows, now).map((d) => (
              <tr key={d.day.getTime()}>
                <td>
                  {d.day.toLocaleDateString(locale, { dateStyle: 'medium' })}
                </td>
                <td>{num(d.tunnels)}</td>
                <td>{num(d.transcodes)}</td>
                <td>{percent(d.cpu)}</td>
                <td>{percent(d.memory)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
