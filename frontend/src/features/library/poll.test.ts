// Run: node --test src/features/library/poll.test.ts (part of scripts/check.sh).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { barHidden, onBar, pollEvery, setBarHidden } from './poll.ts'

test('outside the player, and with the bar up: every 2 s / 10 s as before', () => {
  assert.deepEqual(pollEvery(2000, false), {
    enabled: true,
    staleTime: 2000,
    refetchInterval: 2000,
  })
  assert.equal(pollEvery(10_000, false).refetchInterval, 10_000)
})

test('bar hidden: no reads', () => {
  assert.equal(pollEvery(2000, true).enabled, false)
  assert.equal(pollEvery(10_000, true).enabled, false)
})

test('the bar state notifies on a change only', () => {
  let n = 0
  const off = onBar(() => n++)
  setBarHidden(true)
  setBarHidden(true)
  assert.equal(barHidden(), true)
  setBarHidden(false)
  off()
  setBarHidden(true)
  assert.equal(n, 2)
  setBarHidden(false)
})
