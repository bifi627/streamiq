// The remote's mirror of the TV's next-episode countdown (player/NextCard.tsx):
// Play now plays the next item on the TV, Cancel sends cancelNext.
import * as jf from '../library/jellyfin'
import { useTunnelQuery } from '../library/art'
import { episodeLine, type Item } from '../library/items'
import type { ScreenCommand, ScreenState } from '../gateways/api'

export function UpNext({
  next,
  send,
}: {
  next: NonNullable<ScreenState['next']>
  send: (c: ScreenCommand) => void
}) {
  const item = useTunnelQuery<Item>(jf.item(next.itemId)).data
  return (
    <section className="remote-next" aria-label="Up next">
      <p className="remote-next-name">{item && episodeLine(item)}</p>
      <p role="status">Next episode in {next.secondsLeft} s</p>
      <div className="next-actions">
        <button
          type="button"
          className="primary"
          onClick={() => send({ type: 'play', itemId: next.itemId })}
        >
          Play now
        </button>
        <button type="button" onClick={() => send({ type: 'cancelNext' })}>
          Cancel
        </button>
      </div>
    </section>
  )
}
