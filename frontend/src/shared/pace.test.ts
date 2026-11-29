import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tellIn } from './pace.ts'

test('subscribers hear at most once a second', () => {
  assert.equal(tellIn(5000, -Infinity), 0) // never told: now
  assert.equal(tellIn(5000, 3000), 0) // a second gone: now
  assert.equal(tellIn(5000, 4000), 0)
  assert.equal(tellIn(5000, 4200), 200) // the rest of the second
  assert.equal(tellIn(5000, 5000), 1000)
})
