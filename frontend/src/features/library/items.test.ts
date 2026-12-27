// Run: node --test src/features/library/items.test.ts (part of scripts/check.sh).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  audioTracks,
  clock,
  covers,
  typeName,
  folderUp,
  inProgress,
  pageItem,
  playable,
  playLabel,
  playsAtOnce,
  playState,
  playTarget,
  progress,
  rangeHeader,
  runtime,
  subtitleTracks,
  TICKS_PER_SECOND,
  titleInfo,
  watchedBar,
  years,
  upNext,
  type Item,
} from './items.ts'
import { locale } from '../../shared/i18n.ts'

test('hls.js exclusive range end → inclusive HTTP Range', () => {
  assert.equal(rangeHeader(), undefined)
  assert.equal(rangeHeader(0, 100), 'bytes=0-99')
  assert.equal(rangeHeader(500), 'bytes=500-')
  assert.equal(rangeHeader(undefined, 10), 'bytes=0-9')
})

test('clock formats seconds as m:ss', () => {
  assert.equal(clock(0), '0:00')
  assert.equal(clock(65.9), '1:05')
})

test('covers: video buffered at the playhead (1 s slack)', () => {
  const r = (...p: [number, number][]) => ({
    length: p.length,
    start: (i: number) => p[i][0],
    end: (i: number) => p[i][1],
  })
  assert.equal(covers(undefined, 5), false)
  assert.equal(covers(r(), 5), false) // the webOS stuck state: "video none"
  assert.equal(covers(r([0, 12]), 5), true)
  assert.equal(covers(r([300.4, 312]), 300), true) // first frame just after
  assert.equal(covers(r([0, 12], [300, 312]), 150), false) // seeked into a gap
})

test('audioTracks in debug mode: audio streams only, language + title, codec + layout', () => {
  const name = (c: string) =>
    new Intl.DisplayNames(locale, { type: 'language' }).of(c)
  assert.deepEqual(
    audioTracks(
      [
        { Index: 0, Type: 'Video', Codec: 'h264' },
        { Index: 1, Type: 'Audio', Codec: 'ac3', Channels: 6, Language: 'eng' },
        {
          Index: 2,
          Type: 'Audio',
          Codec: 'aac',
          Channels: 2,
          Language: 'deu',
          Title: 'Commentary',
        },
        { Index: 3, Type: 'Audio', Codec: 'aac', Channels: 1, Language: 'und' },
        { Index: 4, Type: 'Subtitle', Language: 'eng' },
      ],
      true,
    ),
    [
      { value: '1', label: name('eng'), hint: 'AC3 5.1' },
      { value: '2', label: `${name('deu')} · Commentary`, hint: 'AAC stereo' },
      { value: '3', label: 'Track 3', hint: 'AAC mono' },
    ],
  )
  assert.deepEqual(audioTracks(), [])
})

test('subtitleTracks in debug mode: Off + text subtitles only', () => {
  const en = new Intl.DisplayNames(locale, { type: 'language' }).of('eng')
  assert.deepEqual(
    subtitleTracks(
      [
        { Index: 1, Type: 'Audio', Codec: 'aac', IsTextSubtitleStream: true }, // the flag alone isn't enough
        { Index: 2, Type: 'Subtitle', Codec: 'pgssub' }, // image: burn-in only
        {
          Index: 3,
          Type: 'Subtitle',
          Codec: 'subrip',
          Language: 'eng',
          IsTextSubtitleStream: true,
        },
        { Index: 4, Type: 'Subtitle', IsTextSubtitleStream: true },
      ],
      true,
    ),
    [
      { value: '-1', label: 'Off' },
      { value: '3', label: en, hint: 'SRT' },
      { value: '4', label: 'Track 2', hint: '' },
    ],
  )
  assert.deepEqual(subtitleTracks(), [{ value: '-1', label: 'Off' }])
})

test('track hints outside debug mode: no codec, unless two would read the same', () => {
  const audio = (Index: number, Codec: string, Channels: number) => ({
    Index,
    Type: 'Audio',
    Codec,
    Channels,
    Language: 'eng',
  })
  const hints = (o: { value: string; hint?: string }[]) => o.map((x) => x.hint)
  assert.deepEqual(
    hints(
      audioTracks([
        audio(1, 'aac', 1),
        audio(2, 'aac', 2),
        audio(3, 'ac3', 6),
        audio(4, 'dts', 6),
        { ...audio(5, 'dts', 6), Language: 'deu' },
      ]),
    ),
    ['mono', 'stereo', 'AC3 5.1', 'DTS 5.1', '5.1'],
  )
  const sub = (Index: number, Codec: string, Language: string) => ({
    Index,
    Type: 'Subtitle',
    Codec,
    Language,
    IsTextSubtitleStream: true,
  })
  assert.deepEqual(
    hints(
      subtitleTracks([
        sub(1, 'subrip', 'eng'),
        sub(2, 'ass', 'eng'),
        sub(3, 'mov_text', 'deu'),
      ]),
    ),
    [undefined, 'SRT', 'ASS', ''], // Off first
  )
})

test('upNext: in progress, else first unwatched (specials last), else first', () => {
  const ep = (Id: string, season: number, ud?: Item['UserData']) =>
    ({
      Id,
      Name: Id,
      Type: 'Episode',
      ParentIndexNumber: season,
      UserData: ud,
    }) as Item
  const sp = ep('sp', 0)
  const a = ep('a', 1, { Played: true })
  const b = ep('b', 1)
  const c = ep('c', 2, { PlaybackPositionTicks: 5 })
  assert.equal(upNext([sp, a, b, c]).Id, 'c')
  assert.equal(upNext([sp, a, b]).Id, 'b')
  assert.equal(upNext([sp, a]).Id, 'sp')
  assert.equal(upNext([a]).Id, 'a')
  assert.equal(upNext([ep('sw', 0, { Played: true }), a]).Id, 'a')
})

test('upNext: follows the last played episode, also when started mid-series (#1185)', () => {
  const ep = (n: number, day?: number, ud?: Item['UserData']) =>
    ({
      Id: `e${n}`,
      Name: '',
      Type: 'Episode',
      ParentIndexNumber: 1,
      UserData: day
        ? { ...ud, LastPlayedDate: `2026-12-0${day}T20:00:00Z` }
        : ud,
    }) as Item
  const watched = { Played: true }
  const started = { PlaybackPositionTicks: 5 }
  const id = (...e: Item[]) => upNext(e).Id
  assert.equal(id(ep(1), ep(2, 1, watched), ep(3, 2, watched), ep(4)), 'e4')
  // An episode left in progress earlier doesn't hold it back.
  assert.equal(id(ep(1), ep(2, 1, started), ep(3, 2, watched), ep(4)), 'e4')
  assert.equal(id(ep(1, 1, started), ep(2), ep(3, 2, started), ep(4)), 'e3')
  // A watched one after it is skipped; nothing left after it: the first unwatched.
  assert.equal(id(ep(1, 2, watched), ep(2, 1, watched), ep(3)), 'e3')
  assert.equal(id(ep(1), ep(2, 1, watched)), 'e1')
  // Marked unwatched: its date stays, it is not the last played.
  assert.equal(id(ep(1, 1, watched), ep(2), ep(3, 2, { Played: false })), 'e2')
})

test('playState: the position, in progress; watched in the last 10 % (#1185)', () => {
  const at = (s: number) => ({
    Played: false,
    PlaybackPositionTicks: s * TICKS_PER_SECOND,
  })
  const watched = { Played: true, PlaybackPositionTicks: 0 }
  assert.deepEqual(playState(1187, 1320), at(1187)) // 22 min: the last 2:12
  assert.deepEqual(playState(1187.9, 1320), at(1187))
  assert.deepEqual(playState(1188, 1320), watched)
  assert.deepEqual(playState(9.1, 10.02), watched) // not rounded down first
  assert.deepEqual(playState(1320, 1320), watched)
  assert.deepEqual(playState(5, NaN), at(5)) // no duration yet
})

test('playable / playsAtOnce: what a tile opens', () => {
  const at = (Type: string, IsFolder?: boolean) => {
    const i = { Id: '1', Name: 'n', Type, IsFolder }
    return [playable(i), playsAtOnce(i)]
  }
  assert.deepEqual(at('Episode'), [true, true])
  assert.deepEqual(at('Movie'), [true, false]) // its page first
  assert.deepEqual(at('Video'), [true, false]) // its page: Play on…
  assert.deepEqual(at('MusicVideo'), [true, false])
  assert.deepEqual(at('Series'), [false, false])
  assert.deepEqual(at('Season'), [false, false])
  assert.deepEqual(at('BoxSet', true), [false, false])
})

test('runtime, time left and an episode row state', () => {
  const min = 60 * TICKS_PER_SECOND
  const e = { Id: 'e', RunTimeTicks: 42 * min } as Item
  assert.equal(runtime({ Id: 'x' } as Item), '')
  assert.match(runtime(e), /42/)
  assert.equal(progress(e), '')
  const started = { ...e, UserData: { PlaybackPositionTicks: 41.9 * min } }
  assert.ok(inProgress(started))
  assert.match(progress(started), /1.*left/) // at least 1 minute
  const watched = { ...started, UserData: { Played: true } }
  assert.equal(inProgress(watched), false)
  assert.equal(progress(watched), 'Watched')
})

test('pageItem: a season shows its series on that tab', () => {
  const series = { Id: 's', Type: 'Series' } as Item
  const season = { Id: 'n', Type: 'Season', SeriesId: 's' } as Item
  assert.deepEqual(pageItem(series), { item: series })
  assert.equal(pageItem(season), null) // series still loading
  assert.deepEqual(pageItem(season, series), { item: series, season: 'n' })
  const orphan = { Id: 'o', Type: 'Season' } as Item
  assert.deepEqual(pageItem(orphan), { item: orphan })
})

test('folderUp: a library goes home, a folder inside it to its parent', () => {
  const f = (Type: string, ParentId?: string) =>
    folderUp({ Id: 'x', Name: 'x', Type, ParentId })
  assert.equal(f('CollectionFolder', 'root'), null)
  assert.equal(f('UserView', 'root'), null)
  assert.equal(f('Folder', 'lib'), 'lib')
  assert.equal(f('Folder'), null)
})

test('titleInfo: year · runtime or seasons · first genre, gaps left out', () => {
  const movie = {
    Id: 'm',
    Name: 'M',
    Type: 'Movie',
    ProductionYear: 2020,
    RunTimeTicks: 42 * 60 * TICKS_PER_SECOND,
    Genres: ['Drama', 'Crime'],
  }
  assert.equal(titleInfo(movie), `2020 · ${runtime(movie)} · Drama`)
  const show = { Id: 's', Name: 'S', Type: 'Series', Genres: ['Comedy'] }
  assert.equal(titleInfo(show, 1), '1 season · Comedy')
  assert.equal(titleInfo(show, 3), '3 seasons · Comedy')
  assert.equal(titleInfo({ Id: 'v', Name: 'V', Type: 'Video' }), '')
})

test('playLabel: Resume with progress; an episode names its place', () => {
  const v = { Id: 'v', Name: 'V', Type: 'Video' }
  assert.equal(playLabel(v), 'Play')
  const ep = {
    Id: 'e',
    Name: 'E',
    Type: 'Episode',
    ParentIndexNumber: 1,
    IndexNumber: 3,
    UserData: { PlaybackPositionTicks: 5 },
  }
  assert.equal(playLabel(ep), 'Resume · S1 · E3')
  assert.equal(
    playLabel({ ...ep, UserData: { Played: true, PlaybackPositionTicks: 5 } }),
    'Play · S1 · E3',
  )
})

test('playTarget: TV mode → player page; else the detail page playing it', () => {
  const ep: Item = { Id: 'e', Name: 'E', Type: 'Episode', SeriesId: 's' }
  const movie: Item = { Id: 'm', Name: 'M', Type: 'Movie' }
  const video: Item = { Id: 'v', Name: 'V', Type: 'Video' }
  assert.deepEqual(playTarget(ep, true), { to: 'player', itemId: 'e' })
  assert.deepEqual(playTarget(movie, true), { to: 'player', itemId: 'm' })
  assert.deepEqual(playTarget(ep, false), {
    to: 'page',
    itemId: 's',
    play: 'e',
  })
  assert.deepEqual(playTarget(movie, false), {
    to: 'page',
    itemId: 'm',
    play: 'm',
  })
  assert.deepEqual(playTarget(video, false), {
    to: 'page',
    itemId: 'v',
    play: 'v',
  })
  // An episode without a series: no page to land on.
  assert.deepEqual(playTarget({ ...ep, SeriesId: undefined }, false), {
    to: 'player',
    itemId: 'e',
  })
})

test('years: a year, a series its run, empty without one', () => {
  const movie: Item = { Id: 'm', Name: 'M', Type: 'Movie' }
  const series: Item = { Id: 's', Name: 'S', Type: 'Series' }
  assert.equal(years(movie), '')
  assert.equal(years({ ...movie, ProductionYear: 2008 }), '2008')
  const ran = { ...series, ProductionYear: 2008 }
  assert.equal(years({ ...series, Status: 'Continuing' }), '')
  assert.equal(years({ ...ran, Status: 'Continuing' }), '2008 – Present')
  assert.equal(
    years({ ...ran, Status: 'Ended', EndDate: '2013-05-20T00:00:00.0000000Z' }),
    '2008 – 2013',
  )
  assert.equal(
    years({ ...ran, Status: 'Ended', EndDate: '2008-12-01T00:00:00Z' }),
    '2008',
  )
  assert.equal(years({ ...ran, Status: 'Ended' }), '2008')
})

test('watchedBar: position of runtime; a watched item full, also without a runtime', () => {
  const i: Item = { Id: 'v', Name: 'V', Type: 'Movie', RunTimeTicks: 600e7 }
  assert.deepEqual(watchedBar(i), { value: 0, max: 600 })
  const started = { PlaybackPositionTicks: 120e7 }
  assert.deepEqual(watchedBar({ ...i, UserData: started }), {
    value: 120,
    max: 600,
  })
  const played = { Played: true }
  assert.deepEqual(watchedBar({ ...i, UserData: played }), {
    value: 600,
    max: 600,
  })
  const noRuntime = { ...i, RunTimeTicks: undefined, UserData: played }
  assert.deepEqual(watchedBar(noRuntime), { value: 1, max: 1 })
})

test('typeName names the types we know, the rest as Jellyfin sends them', () => {
  assert.equal(typeName('Movie'), 'Movie')
  assert.equal(typeName('BoxSet'), 'BoxSet')
})
