// Jellyfin item shape (the fields the UI reads) + pure helpers (no DOM, so
// node --test can import this file).
import { locale, t, tn } from '../../shared/i18n.ts'
export type Item = {
  Id: string
  Name: string
  Type: string
  IsFolder?: boolean
  CollectionType?: string // a library's kind: 'movies', 'tvshows', 'homevideos' (photos), …
  SeriesId?: string
  SeriesName?: string
  SeasonId?: string
  ParentId?: string
  RunTimeTicks?: number
  ProductionYear?: number
  EndDate?: string // ISO date; a series' last air date
  Status?: string // a series: 'Continuing' | 'Ended'
  Overview?: string
  Genres?: string[]
  IndexNumber?: number
  ParentIndexNumber?: number
  ImageTags?: { Primary?: string }
  BackdropImageTags?: string[]
  ParentBackdropItemId?: string
  ParentBackdropImageTags?: string[]
  UserData?: {
    PlaybackPositionTicks?: number
    Played?: boolean
    IsFavorite?: boolean
    LastPlayedDate?: string // ISO date
    PlayedPercentage?: number // a series: its watched episodes
  }
  MediaSources?: {
    Id?: string
    Bitrate?: number
    DefaultAudioStreamIndex?: number
    MediaStreams?: Stream[]
  }[]
  MediaStreams?: Stream[]
}

type Stream = {
  Index: number
  Type: string
  Codec?: string
  Channels?: number
  Width?: number
  Height?: number
  BitRate?: number
  // Jellyfin's names: Profile "High" / "Main 10", Level 41 (H.264) or 153 (HEVC), VideoRangeType "SDR" / "HDR10"
  Profile?: string
  Level?: number
  BitDepth?: number
  VideoRangeType?: string
  Language?: string
  Title?: string
  IsTextSubtitleStream?: boolean
}

/** The series page's primary button: the last played episode while it is in
 * progress, else the next unwatched one after it. Without either: the
 * in-progress episode, else the first unwatched one, else the first one
 * (specials last each time).
 * From the episodes' user data, not NextUp: the page loads them anyway, and
 * NextUp is empty for a series watched to the end. */
export function upNext(episodes: Item[]) {
  const last = lastPlayed(episodes)
  if (last && inProgress(last)) return last
  const regular = (e: Item) => e.ParentIndexNumber !== 0
  const unwatched = episodes.filter((e) => !e.UserData?.Played)
  const after = last ? episodes.slice(episodes.indexOf(last) + 1) : []
  return (
    after.find((e) => regular(e) && !e.UserData?.Played) ??
    episodes.find(inProgress) ??
    unwatched.find(regular) ??
    unwatched[0] ??
    episodes.find(regular) ??
    episodes[0]
  )
}

/** The watched or in-progress episode with the newest LastPlayedDate (one
 * marked unwatched keeps its date). */
function lastPlayed(episodes: Item[]): Item | undefined {
  const at = (e: Item) => Date.parse(e.UserData?.LastPlayedDate ?? '')
  return episodes
    .filter((e) => (e.UserData?.Played || inProgress(e)) && at(e))
    .sort((a, b) => at(b) - at(a))[0]
}

/** A tile opens the player, not a page: an episode (its Play on… is on the
 * series page). A movie or other video has its page with Play / Resume and
 * Play on…. The Resume spot plays at once regardless. */
export const playsAtOnce = (i: Item) => i.Type === 'Episode'

/** Where playing an item from outside its page goes: TV mode's player page;
 * else its detail page playing it (an episode: its series' page). */
export function playTarget(i: Item, tv: boolean) {
  const page = i.Type === 'Episode' ? i.SeriesId : i.Id
  return tv || !page
    ? ({ to: 'player', itemId: i.Id } as const)
    : ({ to: 'page', itemId: page, play: i.Id } as const)
}

/** Opens in the player, not as a listing. */
export const playable = (i: Item) =>
  !i.IsFolder && i.Type !== 'Series' && i.Type !== 'Season'

const lang = (code?: string) => {
  if (!code || code === 'und') return undefined
  try {
    return new Intl.DisplayNames(locale, { type: 'language' }).of(code)
  } catch {
    return code // not a language code Intl knows
  }
}

/** Track options with their hint: the channel layout, and the codec only in
 * debug mode or when another option would read the same. */
const hinted = (
  tracks: { value: string; label: string; codec: string; layout: string }[],
  debug: boolean,
) =>
  tracks.map(({ value, label, codec, layout }) => {
    const alike = tracks.filter((o) => o.label === label && o.layout === layout)
    return {
      value,
      label,
      hint: [(debug || alike.length > 1) && codec, layout]
        .filter(Boolean)
        .join(' '),
    }
  })

/** The audio menu's options: language (browser locale) + title. */
export function audioTracks(streams: Stream[] = [], debug = false) {
  const layout = (n?: number) =>
    n === 1 ? 'mono' : n === 2 ? 'stereo' : n ? `${n - 1}.1` : ''
  const tracks = streams
    .filter((s) => s.Type === 'Audio')
    .map((s, i) => ({
      value: String(s.Index),
      label:
        [lang(s.Language), s.Title].filter(Boolean).join(' · ') ||
        t('library.track', { n: i + 1 }),
      codec: s.Codec?.toUpperCase() ?? '',
      layout: layout(s.Channels),
    }))
  return hinted(tracks, debug)
}

/** The subtitle menu's options: Off, then each text subtitle (image
 * subtitles need burn-in: out of scope), labelled like the audio menu. */
export function subtitleTracks(streams: Stream[] = [], debug = false) {
  const tracks = streams
    .filter((s) => s.Type === 'Subtitle' && s.IsTextSubtitleStream)
    .map((s, i) => ({
      value: String(s.Index),
      label:
        [lang(s.Language), s.Title].filter(Boolean).join(' · ') ||
        t('library.track', { n: i + 1 }),
      codec: (s.Codec === 'subrip' ? 'srt' : (s.Codec ?? '')).toUpperCase(),
      layout: '',
    }))
  return [
    { value: '-1', label: t('library.subtitlesOff') },
    ...hinted(tracks, debug),
  ]
}

export const clock = (s: number) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

/** hls.js ranges have an exclusive end; HTTP Range's end is inclusive. */
export function rangeHeader(start?: number, end?: number) {
  if (start == null && end == null) return undefined
  return `bytes=${start ?? 0}-${end ? end - 1 : ''}`
}

/** Jellyfin time unit: 100 ns ticks. */
export const TICKS_PER_SECOND = 10_000_000

const minutes = new Intl.NumberFormat(locale, {
  style: 'unit',
  unit: 'minute',
  unitDisplay: 'short',
})
const toMinutes = (ticks: number) => ticks / TICKS_PER_SECOND / 60
const position = (i: Item) => i.UserData?.PlaybackPositionTicks ?? 0

/** "42 min", or '' without a runtime. */
export const runtime = (i: Item) =>
  i.RunTimeTicks ? minutes.format(Math.round(toMinutes(i.RunTimeTicks))) : ''

/** "12 min left" (at least 1), or '' without a runtime. */
export const timeLeft = (i: Item) =>
  i.RunTimeTicks
    ? t('library.timeLeft', {
        time: minutes.format(
          Math.max(1, Math.round(toMinutes(i.RunTimeTicks - position(i)))),
        ),
      })
    : ''

/** Started and not watched to the end. */
export const inProgress = (i: Item) => !i.UserData?.Played && position(i) > 0

export const WATCHED = { Played: true, PlaybackPositionTicks: 0 }

/** What leaving at `t` of `duration` seconds saves: watched in the last 10 %
 * (the credits; Jellyfin's own default, which a UserData write skips), else
 * the position in whole seconds, in progress (again). */
export const playState = (t: number, duration: number) =>
  t >= duration * 0.9
    ? WATCHED
    : { Played: false, PlaybackPositionTicks: Math.floor(t) * TICKS_PER_SECOND }

/** An episode row's state: 'Watched', the time left once started, else ''. */
export const progress = (i: Item) =>
  i.UserData?.Played ? t('library.watched') : inProgress(i) ? timeLeft(i) : ''

/** What the item page shows: the item, or for a season its series on that
 * season's tab; null while the series loads. */
export function pageItem(item: Item, series?: Item) {
  if (item.Type !== 'Season' || !item.SeriesId) return { item }
  return series ? { item: series, season: item.Id } : null
}

/** Video appends in a row that may leave the playhead without video before
 * the player gives up on stream copy (webOS drops stream-copied open-GOP
 * h264 after a seek/resume; the appends "succeed" but buffer nothing). */
export const STUCK_APPENDS = 4

type Ranges = {
  length: number
  start(i: number): number
  end(i: number): number
}

/** Whether a (video) buffered range covers t. 1 s slack: a fragment's first
 * frame can land just after the requested position. */
export const covers = (r: Ranges | undefined, t: number) =>
  !!r &&
  Array.from({ length: r.length }).some(
    (_, i) => r.start(i) - 1 <= t && t <= r.end(i) + 1,
  )

/** The remote's Back: Escape, GoBack/BrowserBack, webOS 461. */
export const isBack = (e: KeyboardEvent) =>
  e.key === 'Escape' ||
  e.key === 'GoBack' ||
  e.key === 'BrowserBack' ||
  e.keyCode === 461 // webOS remote

/** A folder's Back without in-app history: its parent folder, or null for
 * the library home (a library's own parent is Jellyfin's hidden root). */
export const folderUp = (i: Item) =>
  i.Type === 'CollectionFolder' || i.Type === 'UserView'
    ? null
    : (i.ParentId ?? null)

/** The title page's info line: year · runtime (a series: its season count) ·
 * the first genre; what's missing is left out. */
export function titleInfo(item: Item, seasons?: number) {
  const length =
    item.Type === 'Series'
      ? seasons && tn('library.seasons', seasons)
      : runtime(item)
  return [item.ProductionYear, length, item.Genres?.[0]]
    .filter(Boolean)
    .join(' · ')
}

/** The title page's play label for the item it plays: "Play", or "Resume"
 * with progress; an episode adds "· S1 · E3". */
export function playLabel(next: Item) {
  const resumes =
    !next.UserData?.Played && (next.UserData?.PlaybackPositionTicks ?? 0) > 0
  const verb = t(resumes ? 'library.resume' : 'library.play')
  return next.Type === 'Episode'
    ? `${verb} · S${next.ParentIndexNumber ?? '?'} · E${next.IndexNumber ?? '?'}`
    : verb
}

/** A card's year line: the year, a series its run ("2008 – 2013",
 * "2008 – Present"); '' without a year. */
export function years(i: Item) {
  const from = i.ProductionYear
  if (!from) return ''
  if (i.Type !== 'Series') return `${from}`
  if (i.Status === 'Continuing')
    return t('library.yearsOngoing', { from: String(from) })
  const until = i.EndDate && new Date(i.EndDate).getUTCFullYear()
  return until && until !== from ? `${from} – ${until}` : `${from}`
}

/** The watched bar, in seconds: a watched item's is full, also without a
 * runtime. */
export function watchedBar(i: Item) {
  const max = Math.max((i.RunTimeTicks ?? 0) / TICKS_PER_SECOND, 1)
  return {
    value: i.UserData?.Played ? max : position(i) / TICKS_PER_SECOND,
    max,
  }
}

/** An episode as the player names it: "S1 · E2 Name". */
export const episodeLine = (i: Item) =>
  `S${i.ParentIndexNumber ?? '?'} · E${i.IndexNumber ?? '?'} ${i.Name}`

const TYPES: Record<string, string> = {
  Movie: t('library.typeMovie'),
  Series: t('library.typeSeries'),
  Episode: t('library.typeEpisode'),
  Video: t('library.typeVideo'),
}

/** Jellyfin's item Type in words; one we don't name shows as it is. */
export const typeName = (type: string) => TYPES[type] ?? type
