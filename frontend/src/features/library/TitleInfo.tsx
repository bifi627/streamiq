// The title's info column: the heart, Mark as watched / unwatched (not while playing: the
// player would save the position again), the tags, the facts line, the overview
// and genres (phone: behind More), then `children` (Play on…).
import { useState, type ReactNode } from 'react'
import { useTunnelQuery } from './art'
import { Favorite } from './Favorite'
import { titleInfo, type Item } from './items'
import { Tags } from './TagChips'
import { WatchMarks } from './WatchMarks'
import { itemViews, viewCount, type View } from './views'
import { t } from '../../shared/i18n'

export function TitleInfo({
  item,
  seasons,
  playing,
  children,
}: {
  item: Item
  seasons?: number
  playing: boolean
  children: ReactNode
}) {
  const [more, setMore] = useState(false)
  const info = titleInfo(item, seasons)
  // A series has no views of its own; any error (an old gateway's 404) shows nothing.
  const views = useTunnelQuery<View[]>(
    item.Type === 'Series' ? null : itemViews(item.Id),
  )
  const count = viewCount(views.data, item.Id)
  const genres = item.Genres ?? []
  const hasMore = !!item.Overview || genres.length > 1
  return (
    <div className="title-info">
      <div className="title-actions">
        <Favorite item={item} />
        <WatchMarks item={item} hidden={playing} />
        <Tags item={item} />
      </div>
      {info && <p className="muted">{info}</p>}
      {count && <p className="muted">{count}</p>}
      {hasMore && (
        <button
          type="button"
          className="phone-only more-toggle"
          aria-expanded={more}
          onClick={() => setMore(!more)}
        >
          {t(more ? 'library.less' : 'library.more')}
        </button>
      )}
      {hasMore && (
        <div className={more ? 'title-more open' : 'title-more'}>
          {item.Overview && <p className="overview">{item.Overview}</p>}
          {genres.length > 1 && <p className="muted">{genres.join(', ')}</p>}
        </div>
      )}
      {children}
    </div>
  )
}
