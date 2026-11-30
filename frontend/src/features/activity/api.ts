import { getGateways, viaTunnel } from '../gateways/api'
import { getPin } from '../pairing/store'
import { event } from '../../shared/diag'
import { askable, merge, type Fetched } from './history'
import { tunnelsPath } from './household'
import type { Report, Summary, Tunnel } from '../../generated/history'
import { reportPath, reportsPath, type GatewayReports } from './reports'

// Activity reads each gateway's own history over the tunnel: the API keeps none
// (docs/architecture.md, "Tunnel history"). A gateway that can't be asked or
// fails is named as unavailable.
const paired = (id: string) =>
  getPin(id).then(
    (p) => !!p,
    () => false,
  )

export async function loadHistory(admin: boolean) {
  const gateways = await getGateways()
  const fetched = await Promise.all(
    gateways.map(async (g): Promise<Fetched> => {
      if (!askable(g, await paired(g.id))) return { gateway: g }
      try {
        const tunnels = await viaTunnel<Tunnel[]>(g.id, tunnelsPath(admin))
        const summary = admin
          ? await viaTunnel<Summary[]>(g.id, '/streamiq/tunnels/summary')
          : undefined
        return { gateway: g, tunnels, summary }
      } catch (e) {
        event(`activity: ${g.id}: history unavailable: ${e}`)
        return { gateway: g }
      }
    }),
  )
  return merge(fetched)
}

/** Each gateway's problem reports; one that can't be asked or has no endpoint
 * (an older gateway) has none. */
export async function loadReports(admin: boolean) {
  const gateways = await getGateways()
  return Promise.all(
    gateways.map(async (g): Promise<GatewayReports> => {
      const row = { id: g.id, name: g.name ?? 'Unnamed gateway', reports: [] }
      if (!askable(g, await paired(g.id))) return row
      try {
        return {
          ...row,
          reports: await viaTunnel<Report[]>(g.id, reportsPath(admin)),
        }
      } catch (e) {
        event(`activity: ${g.id}: problem reports unavailable: ${e}`)
        return row
      }
    }),
  )
}

/** One report whole, with its text (and, for an admin, the gateway's log lines). */
export async function loadReport(gateway: string, admin: boolean, id: string) {
  const r = await viaTunnel<Report | Report[]>(gateway, reportPath(admin, id))
  // An older gateway ignores ?id= and answers the list.
  if (Array.isArray(r)) throw new Error('the gateway needs an update')
  return r
}
