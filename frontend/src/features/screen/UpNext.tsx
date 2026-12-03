// The remote's mirror of the TV's next-episode countdown (player/NextCard.tsx):
// Play now plays the next item on the TV, Cancel sends cancelNext.
import * as jf from '../library/jellyfin'
import { useTunnelQuery } from '../library/art'
import { episodeLine, type Item } from '../library/items'
import type { ScreenCommand, ScreenState } from '../gateways/api'
import { t } from '../../shared/i18n'

export function UpNext({
  next,
  send,
}: {
  next: NonNullable<ScreenState['next']>
  send: (c: ScreenCommand) => void
}) {
  const item = useTunnelQuery<Item>(jf.item(next.itemId)).data
  return (
    <section className="remote-next" aria-label={t('player.upNext')}>
      <p className="remote-next-name">{item && episodeLine(item)}</p>
      <p role="status">{t('player.nextIn', { left: next.secondsLeft })}</p>
      <div className="next-actions">
        <button
          type="button"
          className="primary"
          onClick={() => send({ type: 'play', itemId: next.itemId })}
        >
          {t('player.playNow')}
        </button>
        <button type="button" onClick={() => send({ type: 'cancelNext' })}>
          {t('player.cancel')}
        </button>
      </div>
    </section>
  )
}
