import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Item } from './items.ts'
import {
  panelOf,
  press,
  shownTag,
  tagLine,
  tagNames,
  tagResults,
  tagSearch,
  taggedIds,
} from './tagpick.ts'

const all = [
  { name: 'Cozy', itemIds: ['b'] },
  { name: 'funny', itemIds: ['a', 'b'] },
]

test('tagNames: no answer, none, or a 404 is no button', () => {
  assert.deepEqual(tagNames(undefined), [])
  assert.deepEqual(tagNames([]), [])
  assert.deepEqual(tagNames(all), ['Cozy', 'funny'])
})

test('taggedIds: null while loading, empty for an unknown tag', () => {
  assert.equal(taggedIds(undefined, 'funny'), null)
  assert.deepEqual(taggedIds(all, 'funny'), ['a', 'b'])
  assert.deepEqual(taggedIds(all, 'gone'), [])
})

const it = (Id: string, Type: string, more: Partial<Item> = {}): Item => ({
  Id,
  Name: Id,
  Type,
  ...more,
})

test('tagResults: movies, series, episodes; episodes by series, season, number', () => {
  const items = [
    it('e3', 'Episode', {
      SeriesName: 'B',
      ParentIndexNumber: 1,
      IndexNumber: 1,
    }),
    it('e2', 'Episode', {
      SeriesName: 'A',
      ParentIndexNumber: 2,
      IndexNumber: 1,
    }),
    it('e1', 'Episode', {
      SeriesName: 'A',
      ParentIndexNumber: 1,
      IndexNumber: 10,
    }),
    it('e0', 'Episode', {
      SeriesName: 'A',
      ParentIndexNumber: 1,
      IndexNumber: 2,
    }),
    it('Zeta', 'Series'),
    it('beta', 'Movie'),
    it('Alpha', 'Movie'),
  ]
  assert.deepEqual(
    tagResults(items).map((i) => i.Id),
    ['Alpha', 'beta', 'Zeta', 'e0', 'e1', 'e2', 'e3'],
  )
})

test('tagLine: an episode names its series and S·E; else the years', () => {
  const ep = it('x', 'Episode', {
    SeriesName: 'Show',
    ParentIndexNumber: 1,
    IndexNumber: 2,
  })
  assert.equal(tagLine(ep), 'Show · S1E2')
  assert.equal(tagLine(it('m', 'Movie', { ProductionYear: 2001 })), '2001')
})

test('tagSearch: no tag drops the param', () => {
  assert.deepEqual(tagSearch('funny'), { tag: 'funny' })
  assert.deepEqual(tagSearch(null), {})
})

test('panelOf: a term opens search, else a tag its list', () => {
  assert.equal(panelOf(), null)
  assert.equal(panelOf(undefined, 'funny'), 'tags')
  assert.equal(panelOf('x', 'funny'), 'search')
  assert.equal(panelOf(undefined, undefined, true), 'wishes')
  assert.equal(panelOf(undefined, 'funny', true), 'tags')
})

test('press: toggles its own panel, swaps the other; clears only a URL with a term or tag', () => {
  assert.deepEqual(press(null, 'tags'), { panel: 'tags', clear: false })
  assert.deepEqual(press('tags', 'tags', undefined, 'funny'), {
    panel: null,
    clear: true,
  })
  assert.deepEqual(press('tags', 'search', undefined, 'funny'), {
    panel: 'search',
    clear: true,
  })
  assert.deepEqual(press('search', 'tags', 'term'), {
    panel: 'tags',
    clear: true,
  })
  assert.deepEqual(press('wishes', 'search', undefined, undefined, true), {
    panel: 'search',
    clear: true,
  })
})

test('shownTag: a search term wins over a tag', () => {
  assert.equal(shownTag(null, 'funny'), 'funny')
  assert.equal(shownTag('term', 'funny'), undefined)
  assert.equal(shownTag(null), undefined)
})
