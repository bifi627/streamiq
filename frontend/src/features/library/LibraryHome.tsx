// Library home with its search field, tag filter and wishes: a term (?q=), a tag
// (?tag=, TagFilter.tsx) or the wishes (?wishes, WishesView.tsx), so Back returns to
// it, shows in place of the shelves (Home.tsx). One at a time: any button clears all.
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { PageBar } from '../../shared/PageBar'
import { Chevron } from '../../shared/Chevron'
import { ErrorView, State } from '../../shared/ErrorView'
import { toAppError } from '../../shared/errors'
import { PosterTile, Shelves } from './Home'
import { usePick, useTunnel, useTunnelQuery } from './art'
import type { Item } from './items'
import * as jf from './jellyfin'
import { RemoteButton } from '../screen/RemoteButton'
import { TagList, TagResults, TagsButton } from './TagFilter'
import { WishFor, WishNews, WishesButton, WishesView } from './WishesView'
import { panelOf, press, shownTag } from './tagpick'
import { fieldText, qSearch, resultLine, searchTerm, sections } from './search'
import { t } from '../../shared/i18n'

export function LibraryHome({
  q,
  tag,
  wishes,
}: {
  q?: string
  tag?: string
  wishes?: boolean
}) {
  const navigate = useNavigate()
  const { gatewayId } = useTunnel()
  const term = searchTerm(q)
  const [panel, setPanel] = useState(panelOf(q, tag, wishes))
  const url = JSON.stringify([q, tag, wishes])
  const [seen, setSeen] = useState(url)
  if (url !== seen) {
    setSeen(url)
    const p = panelOf(q, tag, wishes)
    if (p) setPanel(p) // Back to a search or tag; not the old one while closing
  }
  const toggle = (button: 'search' | 'tags' | 'wishes') => {
    const next = press(panel, button, q, tag, wishes)
    if (next.panel === 'wishes')
      void navigate({ to: '.', search: { wishes: true }, replace: true })
    else if (next.clear) void navigate({ to: '.', search: {}, replace: true })
    setPanel(next.panel)
  }
  const showWishes = !!wishes && panel === 'wishes'
  const open = panel === 'search'
  const filter = shownTag(term, tag)
  return (
    <>
      <PageBar
        title={t('nav.library')}
        actions={
          <>
            <RemoteButton />
            <button
              type="button"
              className="icon-btn"
              aria-label={t('library.watchHistory')}
              title={t('library.watchHistory')}
              onClick={() =>
                navigate({ to: '/g/$gatewayId/history', params: { gatewayId } })
              }
            >
              <svg aria-hidden="true" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="8" />
                <path d="M12 8v4l3 2" />
              </svg>
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={t('library.search')}
              title={t('library.search')}
              aria-expanded={open}
              onClick={() => toggle('search')}
            >
              <svg aria-hidden="true" viewBox="0 0 24 24">
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-4-4" />
              </svg>
            </button>
            <TagsButton
              open={panel === 'tags'}
              onToggle={() => toggle('tags')}
            />
            <WishesButton
              open={panel === 'wishes'}
              onToggle={() => toggle('wishes')}
            />
          </>
        }
      />
      {/* Opened by the button: it takes focus. With a ?q=, the results' first
          card does (Results). */}
      {open && <SearchField q={q ?? ''} autoFocus={!q} />}
      {panel === 'tags' && <TagList tag={tag} autoFocus={!tag} />}
      {term && <Results term={term} />}
      {filter && <TagResults tag={filter} />}
      {showWishes && <WishesView />}
      {/* Stays mounted while searching: a remount would autofocus a card,
          taking focus from the field. */}
      <div hidden={!!term || !!filter || showWishes}>
        <WishNews />
        <Shelves />
      </div>
    </>
  )
}

/** Typing settles into ?q= after a pause, replacing the history entry. */
function SearchField({ q, autoFocus }: { q: string; autoFocus: boolean }) {
  const navigate = useNavigate()
  const [text, setText] = useState(q)
  const [pushed, setPushed] = useState(q) // the last term this field put in the URL
  const [seen, setSeen] = useState(q)
  if (q !== seen) {
    setSeen(q)
    setText(fieldText(text, q, pushed))
  }
  useEffect(() => {
    if (text === q) return
    const t = setTimeout(() => {
      setPushed(text)
      void navigate({ to: '.', search: qSearch(text), replace: true })
    }, 300)
    return () => clearTimeout(t)
  }, [text, q, navigate])
  return (
    <input
      type="search"
      className="search"
      placeholder={t('library.searchPlaceholder')}
      aria-label={t('library.search')}
      enterKeyHint="search"
      autoFocus={autoFocus}
      value={text}
      onChange={(e) => setText(e.target.value)}
    />
  )
}

function Results({ term }: { term: string }) {
  const open = usePick()
  const q = useTunnelQuery<{ Items: Item[] }>(jf.search(term))
  const box = useRef<HTMLElement>(null)
  // Back from a result or a ?q= link: nothing has focus (after the commit,
  // the page left has let go), so the D-pad starts on the first result.
  // While typing, the field keeps it.
  useEffect(() => {
    if (document.activeElement === document.body)
      box.current?.querySelector('button')?.focus()
  }, [q.data])
  if (q.error) return <ErrorView error={toAppError(q.error)} />
  if (!q.data)
    return (
      <div role="status" aria-label={t('library.loading')}>
        <ul className="poster-grid">
          {[0, 1, 2, 3].map((n) => (
            <li key={n}>
              <div className="ph poster" />
              <div className="ph ph-line" />
            </li>
          ))}
        </ul>
      </div>
    )
  if (!q.data.Items.length)
    return (
      <State icon="empty" title={t('library.nothingFound', { term })}>
        <WishFor term={term} />
      </State>
    )
  return (
    <section ref={box} className="home" aria-label={t('library.searchResults')}>
      {sections(q.data.Items).map((s) => (
        <details key={s.title} className="result-section" open>
          <summary>
            <h2>{s.title}</h2>
            <Chevron />
          </summary>
          <ul className="poster-grid" aria-label={s.title}>
            {s.items.map((i) => (
              <PosterTile
                key={i.Id}
                item={i}
                line={resultLine(i)}
                onOpen={open}
              />
            ))}
          </ul>
        </details>
      ))}
    </section>
  )
}
