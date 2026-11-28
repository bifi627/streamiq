// The Library home's tag filter's decisions (TagFilter.tsx): ?tag=<name> lists the titles
// that carry it, from GET /streamiq/tags and one jf.byIds call.
import type { Tag } from '../../generated/tags.ts'
import { years, type Item } from './items.ts'
import { seasonEpisode } from './views.ts'

/** The Tags button's list; empty hides the button: no answer yet, no tags, or
 * a gateway too old to keep them (404). */
export const tagNames = (all: Tag[] | undefined) =>
  all?.map((t) => t.name) ?? []

/** The picked tag's item ids; null until the tags are in, empty for a tag
 * nobody carries (any more). */
export function taggedIds(all: Tag[] | undefined, tag: string) {
  if (!all) return null
  return all.find((t) => t.name === tag)?.itemIds ?? []
}

/** The picked tag's ids Jellyfin's answer left out: items it no longer has,
 * whose tags the filter removes (nobody can on the gone item page). */
export const goneIds = (ids: string[], items: Item[]) =>
  ids.filter((id) => !items.some((i) => i.Id === id))

const RANK: Record<string, number> = { Movie: 0, Series: 1, Episode: 2 }
const rank = (i: Item) => RANK[i.Type] ?? 3
const by = (a: string | number, b: string | number) =>
  typeof a === 'number' && typeof b === 'number'
    ? a - b
    : String(a).localeCompare(String(b))

/** Movies, then series, then episodes: by name; episodes by series, season, number. */
export function tagResults(items: Item[]) {
  const key = (i: Item) => [
    rank(i),
    i.SeriesName ?? i.Name,
    i.ParentIndexNumber ?? 0,
    i.IndexNumber ?? 0,
    i.Name,
  ]
  return [...items].sort((a, b) => {
    const ka = key(a)
    const kb = key(b)
    for (let n = 0; n < ka.length; n++) {
      const d = by(ka[n], kb[n])
      if (d) return d
    }
    return 0
  })
}

/** Under the title: an episode's series and S·E, else the years. */
export const tagLine = (i: Item) =>
  i.Type === 'Episode'
    ? [i.SeriesName, seasonEpisode(i)].filter(Boolean).join(' · ')
    : years(i)

/** The Library home's open panel under the title row. */
export type Panel = 'search' | 'tags' | null

/** The panel a URL opens: a term's search field, else a tag's list. */
export const panelOf = (q?: string, tag?: string): Panel =>
  q ? 'search' : tag ? 'tags' : null

/** A title-row button's press: it opens or closes its panel; either one clears
 * the URL's term and tag (one at a time). */
export const press = (
  open: Panel,
  button: 'search' | 'tags',
  q?: string,
  tag?: string,
) => ({
  panel: open === button ? null : button,
  clear: !!(q || tag),
})

/** The tag whose titles replace the shelves; a search term wins. */
export const shownTag = (term: string | null, tag?: string) =>
  term ? undefined : tag

/** The library route's search params: a term or a tag, never both. */
export const tagSearch = (name: string | null) => (name ? { tag: name } : {})
