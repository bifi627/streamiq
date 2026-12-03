import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  bindActions,
  bindMeta,
  handlersOf,
  metaOf,
  positionOf,
  type Acts,
} from './mediaSession.ts'
import { SKIP } from './keys.ts'
import type { Item } from '../library/items.ts'

test('metadata: an episode by its series, a movie alone, artwork only when loaded', () => {
  const ep = {
    Id: 'e',
    Name: 'Pilot',
    Type: 'Episode',
    SeriesName: 'Show',
  } as Item
  assert.deepEqual(metaOf(ep, 'blob:x'), {
    title: 'Pilot',
    artist: 'Show',
    artwork: 'blob:x',
  })
  assert.deepEqual(metaOf({ Id: 'm', Name: 'Film', Type: 'Movie' }, null), {
    title: 'Film',
  })
})

function acts(next?: () => void) {
  const calls: string[] = []
  let paused = true
  const a: Acts = {
    paused: () => paused,
    toggle: () => {
      calls.push('toggle')
      paused = !paused
    },
    seek: (by) => calls.push(`seek ${by}`),
    seekTo: (t) => calls.push(`to ${t}`),
    next,
  }
  return { a, calls }
}

test('OS buttons call the bar handlers; play/pause only when they change something', () => {
  const { a, calls } = acts()
  const h = handlersOf(a)
  const d = {} as MediaSessionActionDetails
  h.play!(d)
  h.play!(d) // already playing
  h.pause!(d)
  h.pause!(d) // already paused
  h.seekbackward!(d)
  h.seekforward!(d)
  h.seekto!({ action: 'seekto', seekTime: 42 })
  assert.deepEqual(calls, [
    'toggle',
    'toggle',
    `seek ${-SKIP}`,
    `seek ${SKIP}`,
    'to 42',
  ])
})

test('nexttrack: only with a next episode', () => {
  assert.equal(handlersOf(acts().a).nexttrack, undefined)
  let played = 0
  handlersOf(acts(() => played++).a).nexttrack!({} as MediaSessionActionDetails)
  assert.equal(played, 1)
})

test('bind sets every action (null without a handler) and clears them all', () => {
  const set = new Map<string, unknown>()
  const ms = {
    setActionHandler: (k: string, f: unknown) => {
      if (k === 'seekto') throw new TypeError('unknown action') // an older browser
      set.set(k, f)
    },
  } as unknown as MediaSession
  const clear = bindActions(ms, handlersOf(acts().a))
  assert.equal(typeof set.get('play'), 'function')
  assert.equal(set.get('nexttrack'), null)
  clear()
  assert.ok([...set.values()].every((f) => f === null))
})

test('no mediaSession (webOS): nothing throws', () => {
  bindActions(undefined, handlersOf(acts().a))()
  bindMeta(undefined, { title: 't' })()
})

test('metadata is set, then cleared; the play state is not its', () => {
  class MM {
    init: MediaMetadataInit
    constructor(init: MediaMetadataInit) {
      this.init = init
    }
  }
  const g = globalThis as { MediaMetadata?: unknown }
  g.MediaMetadata = MM
  try {
    const ms = {
      metadata: null,
      playbackState: 'playing',
    } as unknown as MediaSession
    const clear = bindMeta(ms, {
      title: 'Pilot',
      artist: 'Show',
      artwork: 'blob:x',
    })
    assert.deepEqual((ms.metadata as unknown as MM).init, {
      title: 'Pilot',
      artist: 'Show',
      artwork: [{ src: 'blob:x' }],
    })
    clear()
    assert.equal(ms.metadata, null)
    assert.equal(ms.playbackState, 'playing') // new artwork mid-play: the play state stays
  } finally {
    delete g.MediaMetadata
  }
})

test('position: none while the duration is unknown, clamped otherwise', () => {
  assert.equal(positionOf(0, 5, 1), null)
  assert.equal(positionOf(NaN, 5, 1), null)
  assert.equal(positionOf(Infinity, 5, 1), null)
  assert.deepEqual(positionOf(100, 120, 0), {
    duration: 100,
    position: 100,
    playbackRate: 1,
  })
})
