import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markData, marks, saveMark } from './marks.ts'
import type { Item } from './items.ts'

const item = (Type: string, UserData?: Item['UserData']) =>
  ({ Id: 'x', Name: 'x', Type, UserData }) as Item

test('marks: in progress both, watched only unwatched, else only watched; playable items only', () => {
  const started = { PlaybackPositionTicks: 5 }
  assert.deepEqual(marks(item('Movie', started)), ['watched', 'unwatched'])
  assert.deepEqual(marks(item('Episode', { Played: true })), ['unwatched'])
  assert.deepEqual(marks(item('Movie')), ['watched'])
  assert.deepEqual(marks(item('Movie', { PlaybackPositionTicks: 0 })), [
    'watched',
  ])
  assert.deepEqual(marks(item('Series', { Played: true })), [])
  assert.deepEqual(marks(item('Season')), [])
})

test('markData: watched is dated now, unwatched clears the position and Played', () => {
  const now = new Date('2026-12-27T20:00:00Z')
  assert.deepEqual(markData('watched', now), {
    Played: true,
    PlaybackPositionTicks: 0,
    LastPlayedDate: '2026-12-27T20:00:00.000Z',
  })
  assert.deepEqual(markData('unwatched', now), {
    Played: false,
    PlaybackPositionTicks: 0,
  })
})

test('saveMark: empty once saved, the message when the save fails', async () => {
  assert.equal(await saveMark(() => Promise.resolve()), '')
  const msg = await saveMark(() => Promise.reject(new Error('boom')))
  assert.ok(msg.length > 0)
})
