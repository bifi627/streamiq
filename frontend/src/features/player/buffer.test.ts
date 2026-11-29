// Run: node --test src/features/player/buffer.test.ts (part of scripts/check.sh).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BUFFER } from './buffer.ts'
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
