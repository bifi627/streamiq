// The heart on a movie or series page and in the photo viewer: the viewer's own Jellyfin favorite
// (UserData.IsFavorite, saved through the already allowlisted UserData POST).
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { tunnelJson } from '../../shared/tunnel'
import { useTunnel } from './art'
import { favorable, flipFavorite } from './heart'
import type { Item } from './items'
import * as jf from './jellyfin'
import { t } from '../../shared/i18n'

/** Movies, series and photos only. */
export function Favorite({ item }: { item: Item }) {
  if (!favorable(item)) return null
  return <Heart key={item.Id} item={item} />
}

function Heart({ item }: { item: Item }) {
  const { gatewayId, pc } = useTunnel()
  const qc = useQueryClient()
  const saved = !!item.UserData?.IsFavorite
  const [on, setOn] = useState(saved)
  const [msg, setMsg] = useState('')
  // A refetch that brings another device's change resets it; not by a key: a
  // remount drops the D-pad's focus after every save.
  const [seen, setSeen] = useState(saved)
  if (saved !== seen) {
    setSeen(saved)
    setOn(saved)
    setMsg('') // a save whose answer was lost did land
  }
  const [busy, setBusy] = useState(false)
  const click = async () => {
    setBusy(true)
    setMsg('')
    const save = (v: boolean) =>
      tunnelJson(pc, jf.userData(item.Id), { IsFavorite: v })
    setMsg(await flipFavorite(on, setOn, save))
    setBusy(false)
    for (const url of [jf.item(item.Id), jf.favorites]) {
      const queryKey = ['tunnel', gatewayId, url]
      // A first fetch still in flight (Home opened before the save landed) has
      // the old list, and invalidate reuses it while the query has no data.
      await qc.cancelQueries({ queryKey })
      void qc.invalidateQueries({ queryKey })
    }
    // On the next load only: the open favorites grid keeps the photo, so the
    // viewer can still step from it.
    void qc.invalidateQueries({
      queryKey: ['tunnel', gatewayId, 'pages', jf.favoritePhotos('', 0)],
      refetchType: 'none',
    })
  }
  return (
    <div className="favorite">
      <button
        type="button"
        aria-pressed={on}
        aria-disabled={busy}
        onClick={() => !busy && click()}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24">
          <path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.2 0 3.8 1.2 5.3 3 1.5-1.8 3.1-3 5.3-3 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z" />
        </svg>
        {t('library.favorite')}
      </button>
      {msg && (
        <p className="error" role="alert">
          {msg}
        </p>
      )}
    </div>
  )
}
