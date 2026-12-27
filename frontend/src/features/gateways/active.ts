// Which gateway is active: this page load's opening pick, then the routes entered.
import { useEffect } from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  activeGateway,
  setActiveGateway,
  setLastGateway,
} from '../../shared/settings'
import { startup } from '../../shared/sendProblem'
import { libraryTarget } from '../../shell'
import type { Gateway } from './api'

let opened = false

/** Applies the opening rule once, on the page load's first list. Returns the
 * gateway it picked by itself, null when the URL or nothing decided. */
export function openApp(list: Gateway[]) {
  startup.listed(list)
  if (opened) return null
  opened = true
  const c = startup.choice()
  if (!c?.pick) return null
  if (c.auto) {
    setActiveGateway(c.pick.id)
    return c.pick.id
  }
  if (c.pick.why === 'URL') setLastGateway(c.pick.id)
  return null
}

/** A gateway route was entered: stored as last used, unless the app chose it. */
function entered(id: string, list: Gateway[]) {
  const active = activeGateway()
  if (id === active) return
  if (id === libraryTarget(undefined, active, list)) setActiveGateway(id)
  else setLastGateway(id)
}

/** Keeps the active gateway in step with the open route; an offline gateway's
 * library home opened as the app's page goes to the gateway picked instead. */
export function useEnteredGateway(
  gatewayId: string | undefined,
  list: Gateway[] | undefined,
) {
  const navigate = useNavigate()
  useEffect(() => {
    if (!list) return
    const picked = openApp(list)
    if (!gatewayId) return
    if (picked && picked !== gatewayId)
      void navigate({
        to: '/g/$gatewayId',
        params: { gatewayId: picked },
        replace: true,
      })
    else entered(gatewayId, list)
  }, [gatewayId, list, navigate])
}
