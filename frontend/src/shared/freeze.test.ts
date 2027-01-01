import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freezes, plays, type Look } from './freeze.ts'

// The lines of a run of looks, 100 ms apart unless a look says otherwise.
function lines(looks: Partial<Look>[]) {
  const look = freezes()
  let t = 10
  return looks
    .map((l) =>
      look({
        ms: 100,
        t: (t += 0.1),
        frames: 0,
        received: 0,
        playing: true,
        ...l,
      }),
    )
    .filter(Boolean)
}
const moving = [{ frames: 1 }, { frames: 3 }] // playing, and the count moves

test('a picture that stands still is one event: length, media time, bytes', () => {
  assert.deepEqual(
    lines([
      ...moving,
      { frames: 5, received: 1_000_000 },
      { frames: 5, received: 1_200_000 },
      { frames: 5, received: 1_700_000 },
      { frames: 9, received: 1_812_000 },
      { frames: 11, received: 9_000_000 },
    ]),
    ['picture froze 300 ms @10.3, 812kB received meanwhile'],
  )
})

test('a shorter stop is no freeze', () => {
  assert.deepEqual(lines([...moving, { frames: 3 }, { frames: 6 }]), [])
})

test('a pause, a seek, missing data or a hidden page is no freeze', () => {
  const off = Array.from({ length: 9 }, () => ({ frames: 3, playing: false }))
  // Playing again, the next frame takes its moment: still none.
  const on = Array.from({ length: 9 }, () => ({ frames: 3 }))
  assert.deepEqual(lines([...moving, ...off, ...on, { frames: 5 }]), [])
})

test('a freeze that ends in a wait or a pause still counts', () => {
  const still = Array.from({ length: 4 }, () => ({ frames: 3 }))
  assert.deepEqual(
    lines([...moving, ...still, { frames: 3, playing: false }]),
    ['picture froze 500 ms @10.2, 0kB received meanwhile'],
  )
})

test('a frame count that never moves is no freeze', () => {
  assert.deepEqual(lines(Array.from({ length: 20 }, () => ({ frames: 0 }))), [])
})

test('a late timer is no freeze: the page was busy, not the picture', () => {
  assert.deepEqual(
    lines([...moving, { frames: 3, ms: 3400 }, { frames: 80 }]),
    [],
  )
})

test('the picture should move: playing, visible, data ahead', () => {
  const v = { paused: false, seeking: false, readyState: 4, currentTime: 10 }
  const buf: [number, number] = [0, 30]
  assert.equal(plays(v, buf, false), true)
  assert.equal(plays(v, buf, true), false)
  assert.equal(plays({ ...v, paused: true }, buf, false), false)
  assert.equal(plays({ ...v, seeking: true }, buf, false), false)
  assert.equal(plays({ ...v, readyState: 2 }, buf, false), false)
  assert.equal(plays(v, [0, 10.3], false), false) // running dry, or the end
  assert.equal(plays(v, undefined, false), false)
})
