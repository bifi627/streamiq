// Run: node --test src/features/screen/starting.test.ts (part of scripts/check.sh).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { picked, reported, startingMs } from './starting.ts'

test('starting for 15 s after a pick, on the picked screen only', () => {
  picked('s1', 1000)
  assert.equal(startingMs('s1', 1000), 15_000)
  assert.equal(startingMs('s1', 15_999), 1)
  assert.equal(startingMs('s1', 16_000), 0)
  assert.equal(startingMs('s1', 60_000), 0)
  assert.equal(startingMs('s2', 1000), 0)
})

test('a reported title ends it; the next pick starts it again', () => {
  picked('s1', 1000)
  reported('s1')
  assert.equal(startingMs('s1', 2000), 0)
  picked('s1', 3000)
  assert.equal(startingMs('s1', 3000), 15_000)
})
