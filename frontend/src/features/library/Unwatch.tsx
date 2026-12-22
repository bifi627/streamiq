// The "Mark as unwatched" button (title page, Continue watching, episode rows);
// `icon`: a compact one beside a card or an episode. Once saved, the gateway's cached
// lists and pages refetch (as after a playback) and `onDone` runs.
import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { tunnelJson } from '../../shared/tunnel'
import { playback, useTunnel } from './art'
import type { Item } from './items'
import * as jf from './jellyfin'
import { resettable, unwatch, UNWATCHED } from './reset'
import { t } from '../../shared/i18n'

export function Unwatch({
  item,
  onDone,
  icon,
  hidden,
}: {
  item: Item
  onDone?: () => void
  icon?: boolean
  hidden?: boolean
}) {
  const { gatewayId, pc } = useTunnel()
  const qc = useQueryClient()
  const button = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  if (hidden || !resettable(item)) return null
  const click = async () => {
    setBusy(true)
    setMsg('')
    const m = await unwatch(async () => {
      await playback.get(gatewayId)?.saved // the player's exit save goes first
      await tunnelJson(pc, jf.userData(item.Id), UNWATCHED)
    })
    setMsg(m)
    setBusy(false)
    if (m) return
    // The button goes away: the D-pad stays in this row, not back at the top.
    if (document.activeElement === button.current)
      button.current?.closest('li')?.querySelector('button')?.focus()
    const queryKey = ['tunnel', gatewayId]
    await qc.cancelQueries({ queryKey }) // one in flight has the old state
    void qc.invalidateQueries({ queryKey })
    onDone?.()
  }
  const label = t('library.markUnwatched')
  return (
    <div className="unwatch">
      <button
        ref={button}
        type="button"
        aria-disabled={busy}
        aria-label={icon ? label : undefined}
        title={icon ? label : undefined}
        onClick={() => !busy && click()}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24">
          <path d="M12 5V2L7 6l5 4V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z" />
        </svg>
        {!icon && label}
      </button>
      {msg && (
        <p className="error" role="alert">
          {msg}
        </p>
      )}
    </div>
  )
}
