import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { setGatewayRelay, type Gateway } from './api'
import { relayMessage, toAppError } from '../../shared/errors'
import { t } from '../../shared/i18n'

// The gateway's relay switch: an admin's, over the tunnel (manage), with what off
// costs; everyone else sees the setting.
export function RelaySetting({ g, manage }: { g: Gateway; manage: boolean }) {
  const qc = useQueryClient()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  if (!manage)
    return (
      <p className="meta muted no-tv">
        {g.relayOff ? t('gateways.relayOff') : t('gateways.relayOn')}
      </p>
    )
  async function toggle(on: boolean) {
    if (busy) return
    setError('')
    setBusy(true)
    try {
      const relay = await setGatewayRelay(g.id, on)
      // Shown at once; the gateway tells the API with a heartbeat.
      qc.setQueryData<Gateway[]>(['gateways'], (gs) =>
        gs?.map((x) => (x.id === g.id ? { ...x, relayOff: !relay } : x)),
      )
      void qc.invalidateQueries({ queryKey: ['gateways'] })
    } catch (e) {
      setError(relayMessage(toAppError(e)))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="relay no-tv">
      <label>
        <input
          type="checkbox"
          checked={!g.relayOff}
          aria-busy={busy}
          onChange={(e) => toggle(e.target.checked)}
        />{' '}
        {t('gateways.allowRelay')}
      </label>
      <p className="hint muted">{t('gateways.relayHint')}</p>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
