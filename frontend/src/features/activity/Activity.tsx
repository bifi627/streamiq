import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { toAppError } from '../../shared/errors'
import { ErrorView, State } from '../../shared/ErrorView'
import { flag, setFlag } from '../../shared/diag'
import { useHousehold } from '../households/household'
import { loadHistory } from './api'
import { byMember, memberLabel } from './household'
import { HouseholdSummary, MemberSelect } from './HouseholdSummary'
import { ProblemReports } from './ProblemReports'
import { RelayUsage } from './RelayUsage'
import { useMembers } from './useMembers'
import {
  byGateway,
  byUse,
  data,
  duration,
  gatewayLabel,
  gatewaysIn,
  route,
  throughput,
  use,
  when,
  type TunnelRow,
} from './tunnels'
import { t } from '../../shared/i18n'

// The household details' Activity tile: tunnels in this household, the last
// 30 days, ≤ 200 per gateway, read from each gateway (mounted only once opened): a member's own; an admin's opens on everyone's, with a per-member summary
// and a member filter.
// oxlint-disable-next-line complexity -- render branching; the filters' decisions live in tunnels.ts
export function Activity() {
  const { me, current } = useHousehold()
  const admin = current?.role === 'admin'
  const q = useQuery({
    queryKey: ['tunnels', admin],
    queryFn: () => loadHistory(admin),
    retry: false, // each try opens a tunnel per gateway
    refetchOnWindowFocus: false,
  })
  const tunnels = q.data?.rows
  const { names, others } = useMembers(admin, me?.userId)
  const [gateway, setGateway] = useState('')
  const [member, setMember] = useState('')
  const [all, setAll] = useState(() => flag('activityAll'))
  const rows = byUse(byMember(byGateway(tunnels ?? [], gateway), member), all)

  return (
    <div className="activity">
      <p>{admin ? t('activity.introAll') : t('activity.introOwn')}</p>
      {q.error && <ErrorView error={toAppError(q.error)} />}
      {q.data?.unavailable.map((g) => (
        <p key={g.id} className="muted">
          {t('activity.unavailable', { name: g.name })}
        </p>
      ))}
      {admin && q.data && (
        <HouseholdSummary rows={q.data.summary} names={names} all={all} />
      )}
      {admin && <RelayUsage />}
      <ProblemReports admin={admin} names={names} />
      {q.isPending && <p role="status">{t('photos.loading')}</p>}
      {tunnels?.length === 0 && !q.data?.unavailable.length && (
        <State icon="empty" title={t('activity.noTunnels')} />
      )}
      {!!tunnels?.length && (
        <>
          <div className="filters">
            <GatewaySelect
              rows={tunnels}
              value={gateway}
              onChange={setGateway}
            />
            {admin && (
              <MemberSelect
                value={member}
                onChange={setMember}
                me={me?.userId}
                others={others}
                names={names}
              />
            )}
          </div>
          <label>
            <input
              type="checkbox"
              checked={all}
              onChange={(e) => {
                setAll(e.target.checked)
                setFlag('activityAll', e.target.checked)
              }}
            />{' '}
            {t('activity.showAll')}
          </label>
          <TunnelTable rows={rows} admin={admin} names={names} />
          {rows.length === 0 && (
            <p className="muted">{t('activity.noneShown')}</p>
          )}
          <p className="muted meta">{t('activity.window')}</p>
        </>
      )}
    </div>
  )
}

function TunnelTable({
  rows,
  admin,
  names,
}: {
  rows: TunnelRow[]
  admin: boolean
  names: Map<string, string> | undefined
}) {
  return (
    <div className="table-scroll">
      <table aria-label={t('activity.tunnels')}>
        <thead>
          <tr>
            <th>{t('activity.when')}</th>
            {admin && <th>{t('household.member')}</th>}
            <th>{t('gateways.gateway')}</th>
            <th>{t('activity.use')}</th>
            <th>{t('activity.route')}</th>
            <th>{t('activity.duration')}</th>
            <th>{t('activity.data')}</th>
            <th>{t('activity.throughput')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{when(r)}</td>
              {admin && <td>{memberLabel(r.userId, names)}</td>}
              <td>{gatewayLabel(r)}</td>
              <td>{use(r)}</td>
              <td>{route(r)}</td>
              <td>{duration(r)}</td>
              <td>{data(r)}</td>
              <td>{throughput(r)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function GatewaySelect(p: {
  rows: TunnelRow[]
  value: string
  onChange: (gatewayId: string) => void
}) {
  return (
    <select
      aria-label={t('gateways.gateway')}
      value={p.value}
      onChange={(e) => p.onChange(e.target.value)}
    >
      <option value="">{t('activity.allGateways')}</option>
      {gatewaysIn(p.rows).map((g) => (
        <option key={g.id} value={g.id}>
          {g.name}
        </option>
      ))}
    </select>
  )
}
