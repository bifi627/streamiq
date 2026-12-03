import { memberLabel, shownTunnels, type SummaryRow } from './household'
import { bytes } from './tunnels'

import type { Member } from '../../generated/members'
import { locale, t } from '../../shared/i18n'

export function MemberSelect(p: {
  value: string
  onChange: (userId: string) => void
  me: string | undefined
  others: Member[]
  names: Map<string, string> | undefined
}) {
  return (
    <select
      aria-label={t('household.member')}
      value={p.value}
      onChange={(e) => p.onChange(e.target.value)}
    >
      <option value="">{t('activity.everyone')}</option>
      <option value={p.me}>{t('activity.me')}</option>
      {p.others.map((m) => (
        <option key={m.userId} value={m.userId}>
          {p.names?.get(m.userId)}
        </option>
      ))}
    </select>
  )
}

// Admin only: per member over the last 30 days; the count follows the checkbox.
export function HouseholdSummary(p: {
  rows: SummaryRow[]
  names: Map<string, string> | undefined
  all: boolean
}) {
  if (!p.rows.length) return null
  return (
    <div className="table-scroll">
      <table aria-label={t('activity.membersActivity')}>
        <thead>
          <tr>
            <th>{t('household.member')}</th>
            <th>{t('activity.tunnels')}</th>
            <th>{t('activity.failures')}</th>
            <th>{t('activity.relayedData')}</th>
          </tr>
        </thead>
        <tbody>
          {p.rows.map((s) => (
            <tr key={s.userId}>
              <td>{memberLabel(s.userId, p.names)}</td>
              <td>{shownTunnels(s, p.all).toLocaleString(locale)}</td>
              <td>{s.failed.toLocaleString(locale)}</td>
              <td>{bytes(s.relayedBytes)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
