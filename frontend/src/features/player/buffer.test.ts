// Run: node --test src/features/player/buffer.test.ts (part of scripts/check.sh).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BUFFER, bufferFor, dropFrom } from './buffer.ts'
import { SKIP } from './keys.ts'

test('forward buffer as before: up to 60 s, 60 MB at high bitrates', () => {
  assert.equal(BUFFER.maxMaxBufferLength, 60)
  assert.equal(BUFFER.maxBufferLength, 4)
  assert.equal(BUFFER.maxBufferSize, 60_000_000)
  // 8 Mbps: the 60 MB budget is exactly the 60 s cap.
  assert.equal((BUFFER.maxBufferSize * 8) / 8_000_000, 60)
})

test('back buffer: 30 s, room for two −10 s seeks', () => {
  assert.equal(BUFFER.backBufferLength, 30)
  assert.ok(BUFFER.backBufferLength >= 2 * SKIP)
})

test('TV mode halves the forward budget and nothing else', () => {
  assert.deepEqual(bufferFor(false), BUFFER)
  assert.deepEqual(bufferFor(true), { ...BUFFER, maxBufferSize: 30_000_000 })
})

const tr = (...r: [number, number][]) => ({
  length: r.length,
  start: (i: number) => r[i][0],
  end: (i: number) => r[i][1],
})

test('a seek back drops every range ahead the playhead is not joined to', () => {
  // Outside the buffer: all of it.
  assert.equal(dropFrom(tr([40, 100]), 10), 39.95)
  // Inside a range: only what an earlier seek left further ahead.
  assert.equal(dropFrom(tr([0, 30], [40, 100]), 10), 39.95)
  assert.equal(dropFrom(tr([0, 30], [40, 60], [90, 100]), 35), 39.95)
})

test('a seek back inside the buffer drops nothing', () => {
  assert.equal(dropFrom(tr([0, 60]), 10), undefined)
  assert.equal(dropFrom(tr([0, 5], [8, 60]), 10), undefined) // a range behind
  assert.equal(dropFrom(tr([0, 30], [30.067, 60]), 10), undefined) // a hole hls.js plays over
  assert.equal(dropFrom(tr([10.05, 60]), 10), undefined) // a hair before the start
  assert.equal(dropFrom(tr(), 10), undefined)
})
