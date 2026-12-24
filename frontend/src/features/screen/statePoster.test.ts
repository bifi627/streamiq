import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ScreenState } from '../gateways/api'
import { statePoster } from './statePoster.ts'

const S = 10_000_000 // ticks per second
const at = (sec: number, o: Partial<ScreenState> = {}): ScreenState => ({
  itemId: 'a',
  positionTicks: sec * S,
  durationTicks: 100 * S,
  paused: false,
  audio: 1,
  subtitle: -1,
  ...o,
})

/** A poster on a hand-set clock: tick(sec, state) → did it post? */
function poster() {
  let ms = 0
  const sent: ScreenState[] = []
  const f = { fail: false }
  const take = statePoster(
    (s) => {
      sent.push(s)
      return f.fail ? Promise.reject(new Error('lost')) : Promise.resolve()
    },
    () => ms,
  )
  const tick = async (sec: number, s: ScreenState) => {
    ms = sec * 1000
    const before = sent.length
    take(s)
    await new Promise((r) => setTimeout(r)) // the post settles
    return sent.length > before
  }
  return { tick, sent, f }
}

test('steady playback: the first state, then one every 10 s', async () => {
  const { tick } = poster()
  const posts: number[] = []
  for (let t = 0; t <= 25; t++) if (await tick(t, at(5 + t))) posts.push(t)
  assert.deepEqual(posts, [0, 10, 20])
})

test('anything but the position changing posts at once', async () => {
  const { tick } = poster()
  await tick(0, at(5))
  for (const [t, s] of [
    [1, at(6, { paused: true })],
    [2, at(6, { audio: 2 })],
    [3, at(9, { subtitle: 3 })],
    [4, at(10, { next: { itemId: 'b', secondsLeft: 9 } })],
    [5, at(11, { next: { itemId: 'b', secondsLeft: 8 } })],
    [6, at(12, { itemId: 'b' })],
    [7, at(13, { itemId: 'b', durationTicks: 50 * S })],
  ] as const)
    assert.equal(await tick(t, s), true, `t=${t}`)
})

test('a position over 1.5 s off the prediction posts: a seek either way, a stall', async () => {
  for (const [pos, want] of [
    [7.5, false],
    [7.6, true],
    [4.5, false],
    [4.4, true],
  ] as const) {
    const { tick } = poster()
    await tick(0, at(5))
    assert.equal(await tick(1, at(pos)), want, `${pos}`)
  }
  const { tick } = poster()
  await tick(0, at(5))
  assert.equal(await tick(1, at(5)), false)
  assert.equal(await tick(2, at(5)), true) // standing still for 2 s
})

test('paused, idle and at the end the position is expected to stand still', async () => {
  for (const s of [at(5, { paused: true }), at(5, { itemId: '' }), at(100)]) {
    const { tick } = poster()
    await tick(0, s)
    for (let t = 1; t < 10; t++) assert.equal(await tick(t, s), false)
    assert.equal(await tick(10, s), true)
  }
})

test('an unknown duration (0) does not cap the prediction', async () => {
  const { tick } = poster()
  await tick(0, at(5, { durationTicks: 0 }))
  assert.equal(await tick(5, at(10, { durationTicks: 0 })), false)
})

test('a failed post is made up for by the next state', async () => {
  const { tick, f } = poster()
  f.fail = true
  await tick(0, at(5))
  f.fail = false
  assert.equal(await tick(1, at(6)), true)
  assert.equal(await tick(2, at(7)), false)
})
