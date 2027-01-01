// Library home: Continue watching, Next up, Favorites, Recently added and the libraries (the shell
// nav has no tunnel, so they live here), each a row that scrolls sideways.
// Continue watching is the Resume spot (the first in-progress item; its Resume
// button takes first focus, so one OK press resumes) + up to 3 more, stacked
// on a phone.
// Arrow keys: GatewayLibrary's D-pad container (Library.tsx).
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { AppError, toAppError } from '../../shared/errors'
import {
  homeLists,
  homeView,
  ok,
  order,
  shelf,
  startedSeries,
  titles,
  type Shelf,
} from './shelves'
import { ErrorView, State } from '../../shared/ErrorView'
import {
  backdrop,
  items,
  primary,
  usePick,
  usePlay,
  useTunnel,
  useArt,
  useTunnelQuery,
  type Art,
} from './art'
import {
  clock,
  inProgress,
  playable,
  TICKS_PER_SECOND,
  timeLeft,
  typeName,
  watchedBar,
  years,
  type Item,
} from './items'
import * as jf from './jellyfin'
import { videoLibraries } from '../photos/gallery'
import { t } from '../../shared/i18n'
import { WatchMarks } from './WatchMarks'
const title = (i: Item) => i.SeriesName ?? i.Name
function meta(i: Item) {
  const left = timeLeft(i)
  const what =
    i.Type === 'Episode'
      ? `S${i.ParentIndexNumber ?? '?'} · E${i.IndexNumber ?? '?'} ${i.Name}`
      : (i.ProductionYear ?? typeName(i.Type))
  return [what, left].filter(Boolean).join(' · ')
}

export function Shelves() {
  const { gatewayId, pc } = useTunnel()
  const navigate = useNavigate()
  // Resume and Next up are never cached (progress changes); the other rows are
  // cached queries (the heart refreshes Favorites).
  const [resume, setResume] = useState<Shelf | null>(null)
  const [next, setNext] = useState<Shelf | null>(null)
  const [resets, setResets] = useState(0) // each reads both rows again
  useEffect(() => {
    let live = true // a late answer from before a reset has the old rows
    const read = (url: string) => items(pc, gatewayId, url)
    const show = (row: Promise<Item[]>, set: (s: Shelf) => void) =>
      row.catch(toAppError).then((s) => live && set(s))
    const nextUp = async () => {
      const next = await read(jf.nextUp)
      const ids = next.flatMap((e) => e.SeriesId ?? [])
      return ids.length ? startedSeries(next, await read(jf.byIds(ids))) : next
    }
    void show(read(jf.resume), setResume)
    void show(nextUp(), setNext)
    return () => {
      live = false
    }
  }, [pc, gatewayId, resets])
  const favorites = shelf(useTunnelQuery(jf.favorites))
  const added = shelf(useTunnelQuery(jf.recentlyAdded))
  const all = shelf(useTunnelQuery<{ Items: Item[] }>(jf.userViews))
  const views = Array.isArray(all) ? videoLibraries(all) : all // photos: their own tab
  // First visit: all settled before the home shows, so first focus lands
  // once, in its place. A revisit with its rows cached shows at once; the Resume spot
  // and Next up join when they answer.
  const [warm] = useState(() => !!favorites && !!added && !!views)
  const lists = homeLists(
    { favorites, recent: added, views },
    { resume, next },
    warm,
  )
  // Rows that answer while the user types in the search field: no focus grab.
  const free = !(document.activeElement instanceof HTMLInputElement)

  const play = usePlay()
  const page = (i: Item) =>
    navigate({
      to: '/g/$gatewayId/i/$itemId',
      params: { gatewayId, itemId: i.Id },
    })
  const open = (i: Item) => (playable(i) ? play(i) : page(i))
  const pick = usePick() // Next up, Favorites, Recently added + Library: a movie opens its page
  const drop = (i: Item) => {
    setResume((r) => (Array.isArray(r) ? r.filter((x) => x.Id !== i.Id) : r))
    setResets((n) => n + 1)
  }
  const episodes = (i: Item) =>
    navigate({
      to: '/g/$gatewayId/i/$itemId',
      params: { gatewayId, itemId: i.SeasonId ?? i.SeriesId ?? i.Id },
    })

  if (!lists) return <HomePlaceholder />
  const { spot, more, first, empty } = homeView(lists, warm)
  if (empty) return <State icon="empty" title={t('library.nothingHere')} />
  return (
    <div className="home">
      <Row title={titles.resume} error={lists.resume}>
        {[]}
      </Row>
      {spot && (
        <div className="resume">
          <article className="spot">
            <Artwork art={backdrop(spot)} width={1280} className="spot-art" />
            <div className="spot-body">
              <p className="kicker">{titles.resume}</p>
              <h2 className="spot-title">{title(spot)}</h2>
              <p className="spot-meta">{meta(spot)}</p>
              <div className="spot-actions">
                <button
                  type="button"
                  className="primary"
                  autoFocus={!warm && free} // a revisit: focus stays where it landed
                  onClick={() => open(spot)}
                >
                  <svg aria-hidden="true" viewBox="0 0 24 24">
                    <path d="M7 4v16l13-8z" />
                  </svg>
                  {t('library.resume')}
                </button>
                {spot.SeriesId && (
                  <button type="button" onClick={() => episodes(spot)}>
                    {t('library.episodes')}
                  </button>
                )}
                {/* Keyed: the next spot's buttons must not inherit focus (a second OK press). */}
                <WatchMarks
                  key={spot.Id}
                  item={spot}
                  onDone={() => drop(spot)}
                />
              </div>
            </div>
            <Watched item={spot} />
          </article>
          {more.length > 0 && (
            <ul className="more">
              {more.map((i) => (
                <li key={i.Id}>
                  <button
                    type="button"
                    className="side"
                    onClick={() => open(i)}
                  >
                    <Artwork art={backdrop(i)} width={320} className="thumb" />
                    <span>
                      <b>{title(i)}</b>
                      <small className="muted">{meta(i)}</small>
                      <Watched item={i} />
                    </span>
                  </button>
                  <WatchMarks item={i} onDone={() => drop(i)} icon />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {order.slice(1).map((k) => (
        <Row key={k} title={titles[k]} error={lists[k]}>
          {ok(lists[k]).map((i, n) => (
            <Pick
              key={i.Id}
              item={i}
              art={primary(i)}
              wide={k === 'views'}
              first={free && first === k && n === 0}
              onOpen={pick}
            />
          ))}
        </Row>
      ))}
    </div>
  )
}

/** The home's shape while its rows load: the spot and one row of covers. */
function HomePlaceholder() {
  return (
    <div className="home" role="status" aria-label={t('library.loading')}>
      <div className="ph ph-spot" />
      <section className="shelf">
        <div className="ph ph-h2" />
        <ul>
          {[0, 1, 2, 3, 4, 5].map((n) => (
            <li key={n} className="ph ph-cover" />
          ))}
        </ul>
      </section>
    </div>
  )
}

/** A row; with no children, only its error (Continue watching's, whose items are the spot). */
function Row({
  title,
  error,
  children,
}: {
  title: string
  error: Shelf
  children: ReactNode[]
}) {
  const failed = error instanceof AppError
  if (!failed && !children.length) return null
  return (
    <section className="shelf">
      <h2>{title}</h2>
      {failed ? <ErrorView error={error} /> : <ul>{children}</ul>}
    </section>
  )
}

function Pick({
  item,
  art,
  wide,
  first,
  onOpen,
}: {
  item: Item
  art: Art | null
  wide?: boolean
  first?: boolean
  onOpen: (i: Item) => void
}) {
  return (
    <li>
      <button
        type="button"
        className={wide ? 'pick wide' : 'pick'}
        autoFocus={first}
        onClick={() => onOpen(item)}
      >
        <Artwork
          art={art}
          card={item}
          width={wide ? 416 : 248}
          className={wide ? 'frame' : 'cover'}
        />
        <span className="card-line">{title(item)}</span>
        <YearLine item={item} />
      </button>
    </li>
  )
}

/** A grid card (folder listing, search results); `line` under the title, an
 * empty line of the same height without one. */
export function PosterTile({
  item: i,
  line,
  onOpen,
}: {
  item: Item
  line: string
  onOpen: (i: Item) => void
}) {
  return (
    <li>
      <button type="button" onClick={() => onOpen(i)} className="poster-tile">
        <span className="poster-box">
          <Artwork art={primary(i)} card={i} width={280} className="poster" />
          {(inProgress(i) || i.UserData?.Played) && <Watched item={i} />}
        </span>
        <span className="card-line">
          {i.IndexNumber != null &&
            i.Type === 'Episode' &&
            `${i.IndexNumber}. `}
          {i.Name}
        </span>
        <small className="card-line muted">{line || ' '}</small>
      </button>
    </li>
  )
}

/** A card's year line; with none, an empty line of the same height. */
export function YearLine({ item }: { item: Item }) {
  return <small className="card-line muted">{years(item) || '\u00a0'}</small>
}

export function Watched({ item }: { item: Item }) {
  const { value, max } = watchedBar(item)
  const dur = (item.RunTimeTicks ?? 0) / TICKS_PER_SECOND
  return (
    <progress
      max={max}
      value={value}
      aria-label={t('library.watchedOf', {
        title: [item.SeriesName, item.Name].filter(Boolean).join(', '),
      })}
      aria-valuetext={t('library.timeOf', {
        at: clock(value),
        total: clock(dur),
      })}
    />
  )
}

/** An image box (size from `className`); loads the image when it scrolls into view.
 *  With `card`, a box with no image to show (none, or it failed) is a tint
 *  per title, without text: the card names the title. */
export function Artwork({
  art,
  card,
  width,
  height,
  className,
}: {
  art: Art | null
  card?: Item
  width: number
  height?: number
  className: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const key = art && `${art.id}/${art.type}/${art.tag}/${width}x${height}`
  const [seen, setSeen] = useState<string | null>(null) // the key whose box came on screen
  useEffect(() => {
    const el = box.current
    if (!key || !el) return
    const io = new IntersectionObserver(
      (es) => {
        if (!es.some((e) => e.isIntersecting)) return
        io.disconnect()
        setSeen(key)
      },
      { rootMargin: '100px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [key])
  const q = useArt(art, width, seen !== null && seen === key, height)
  const url = q.data
  const failed = q.isError || q.data === null
  if (card && (!art || failed))
    return (
      <div
        ref={box}
        className={`art ${className} title-card tint-${tint(card.Name)}`}
      />
    )
  return (
    <div ref={box} className={`art ${className}`}>
      {art && url && <img src={url} alt="" />}
    </div>
  )
}

/** A muted colour per title (one of 12 .tint-N classes in index.css): the
 * same name always gets the same one. */
function tint(name: string) {
  let h = 0
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360
  // * 137: names one letter apart land far apart, not on the next hue.
  return ((h * 137) % 360) % 12
}
