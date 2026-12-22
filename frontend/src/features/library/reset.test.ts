import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resettable, unwatch } from './reset.ts'
import type { Item } from './items.ts'

const item = (Type: string, UserData?: Item['UserData']) =>
  ({ Id: 'x', Name: 'x', Type, UserData }) as Item

test('resettable: an in-progress or watched playable item only', () => {
  assert.equal(resettable(item('Movie', { PlaybackPositionTicks: 5 })), true)
  assert.equal(resettable(item('Episode', { Played: true })), true)
  assert.equal(resettable(item('Movie')), false)
  assert.equal(resettable(item('Movie', { PlaybackPositionTicks: 0 })), false)
  assert.equal(resettable(item('Series', { Played: true })), false)
})

test('unwatch: empty once saved, the message when the save fails', async () => {
  assert.equal(await unwatch(() => Promise.resolve()), '')
  const msg = await unwatch(() => Promise.reject(new Error('boom')))
  assert.ok(msg.length > 0)
})
