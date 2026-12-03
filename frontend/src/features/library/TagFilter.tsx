// The Library home's tag filter: the Tags button, its list of the gateway's tags,
// and a picked tag's titles in place of the shelves. Decisions in tagpick.ts.
import { useEffect, useRef } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { ErrorView, State } from '../../shared/ErrorView'
import { toAppError } from '../../shared/errors'
import { PosterTile } from './Home'
import { usePick, useTunnelQuery } from './art'
import type { Item } from './items'
import * as jf from './jellyfin'
import { TAGS, type Tag } from './tags'
import { tagLine, tagNames, tagResults, tagSearch, taggedIds } from './tagpick'
import { t } from '../../shared/i18n'

export function TagsButton({
  open,
  onToggle,
}: {
  open: boolean
  onToggle: () => void
}) {
  const all = useTunnelQuery<Tag[]>(TAGS)
  if (!tagNames(all.data).length) return null
  return (
    <button
      type="button"
      className="icon-btn"
      aria-label={t('tags.tags')}
      title={t('tags.tags')}
      aria-expanded={open}
      onClick={onToggle}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z" />
        <circle cx="7.5" cy="7.5" r="1.5" />
      </svg>
    </button>
  )
}

/** Picking a tag replaces the history entry, like a search term; the picked one
 * clears it. Opened by the button, the first tag takes focus (as the search field). */
export function TagList({
  tag,
  autoFocus,
}: {
  tag?: string
  autoFocus: boolean
}) {
  const navigate = useNavigate()
  const all = useTunnelQuery<Tag[]>(TAGS)
  if (!tagNames(all.data).length) return null // as the button: the last tag gone
  return (
    <ul className="tag-filter" aria-label={t('tags.tags')}>
      {tagNames(all.data).map((n, i) => (
        <li key={n}>
          <button
            type="button"
            autoFocus={autoFocus && i === 0}
            className="chip"
            aria-pressed={n === tag}
            onClick={() =>
              navigate({
                to: '.',
                search: tagSearch(n === tag ? null : n),
                replace: true,
              })
            }
          >
            {n}
          </button>
        </li>
      ))}
    </ul>
  )
}

export function TagResults({ tag }: { tag: string }) {
  const open = usePick()
  const all = useTunnelQuery<Tag[]>(TAGS)
  const ids = taggedIds(all.data, tag)
  // ponytail: one call with every id (~37 chars each in the URL); chunks like
  // the watch history if a tag ever carries hundreds of titles.
  const q = useTunnelQuery<{ Items: Item[] }>(
    ids?.length ? jf.byIds(ids) : null,
  )
  const box = useRef<HTMLUListElement>(null)
  // Back from a title: the D-pad starts on the first one (as in search).
  useEffect(() => {
    if (document.activeElement === document.body)
      box.current?.querySelector('button')?.focus()
  }, [q.data])
  const error = all.error ?? q.error
  if (error) return <ErrorView error={toAppError(error)} />
  if (ids?.length === 0 || q.data?.Items.length === 0)
    return <State icon="empty" title={t('tags.nothingTagged', { tag })} />
  if (!q.data)
    return (
      <div
        className="ph poster"
        role="status"
        aria-label={t('library.loading')}
      />
    )
  return (
    <ul
      ref={box}
      className="poster-grid"
      aria-label={t('tags.tagged', { tag })}
    >
      {tagResults(q.data.Items).map((i) => (
        <PosterTile key={i.Id} item={i} line={tagLine(i)} onOpen={open} />
      ))}
    </ul>
  )
}
