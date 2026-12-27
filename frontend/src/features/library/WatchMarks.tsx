// The "Mark as watched" / "Mark as unwatched" buttons (title page, Continue
// watching, episode rows), those that apply (marks.ts); `icon`: compact ones
// beside a card or an episode. Once saved, the gateway's cached
// lists and pages refetch (as after a playback) and `onDone` runs.
import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { tunnelJson } from '../../shared/tunnel'
import { playback, useTunnel } from './art'
import type { Item } from './items'
import * as jf from './jellyfin'
import { markData, marks, saveMark, type Mark } from './marks'
import { t } from '../../shared/i18n'

type Props = { item: Item; onDone?: () => void; icon?: boolean }

const LOOK = {
  watched: {
    label: 'library.markWatched',
    path: 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z',
  },
  unwatched: {
    label: 'library.markUnwatched',
    path: 'M12 5V2L7 6l5 4V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z',
  },
} as const

export const WatchMarks = ({
  hidden,
  ...props
}: Props & { hidden?: boolean }) =>
  hidden ? null : (
    <div className="watch-marks">
      {marks(props.item).map((m) => (
        <MarkButton key={m} mark={m} {...props} />
      ))}
    </div>
  )

function MarkButton({ mark, item, onDone, icon }: Props & { mark: Mark }) {
  const { gatewayId, pc } = useTunnel()
  const qc = useQueryClient()
  const button = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const click = async () => {
    setBusy(true)
    setMsg('')
    const m = await saveMark(async () => {
      await playback.get(gatewayId)?.saved // the player's exit save goes first
      await tunnelJson(pc, jf.userData(item.Id), markData(mark, new Date()))
    })
    setMsg(m)
    setBusy(false)
    if (m) return
    // The button goes away: the D-pad stays in its row, not back at the top.
    if (document.activeElement === button.current)
      button.current
        ?.closest('li, .title-actions')
        ?.querySelector('button')
        ?.focus()
    const queryKey = ['tunnel', gatewayId]
    await qc.cancelQueries({ queryKey }) // one in flight has the old state
    void qc.invalidateQueries({ queryKey })
    onDone?.()
  }
  const label = t(LOOK[mark].label)
  return (
    <div className="watch-mark">
      <button
        ref={button}
        type="button"
        aria-disabled={busy}
        aria-label={icon ? label : undefined}
        title={icon ? label : undefined}
        onClick={() => !busy && click()}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24">
          <path d={LOOK[mark].path} />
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
