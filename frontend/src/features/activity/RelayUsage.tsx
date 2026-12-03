import { useQuery } from '@tanstack/react-query'
import { authed } from '../../shared/api'
import { relayLabel } from './relay'
import { bytes } from './tunnels'
import type { Usage } from '../../generated/relayusage'
import { t } from '../../shared/i18n'

// Admin only: from the API, so it shows while the gateways are offline.
export function RelayUsage() {
  const q = useQuery({
    queryKey: ['relay-usage'],
    queryFn: () => authed<Usage[]>('/relay-usage'),
  })
  if (q.error) return <p className="muted">{t('activity.relayUnavailable')}</p>
  if (!q.data?.length) return null
  return (
    <>
      <h2>{t('activity.relayTitle')}</h2>
      <div className="table-scroll">
        <table aria-label={t('activity.relayTitle')}>
          <thead>
            <tr>
              <th>{t('gateways.gateway')}</th>
              <th>{t('activity.thisMonth')}</th>
              <th>{t('activity.lastMonth')}</th>
            </tr>
          </thead>
          <tbody>
            {q.data.map((u) => (
              <tr key={u.gatewayId}>
                <td>{relayLabel(u)}</td>
                <td>{bytes(u.thisMonth)}</td>
                <td>{bytes(u.lastMonth)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted meta">{t('activity.relayNote')}</p>
    </>
  )
}
