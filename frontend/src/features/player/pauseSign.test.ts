import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pauseSign, still } from './pauseSign.ts'

const v = { paused: true, ended: false, readyState: 4 }

test('still: paused on a frame', () => {
  assert.equal(still(v), true)
  assert.equal(still({ ...v, readyState: 2 }), true)
  assert.equal(still({ ...v, paused: false }), false)
})

test('not still while a title loads or after its end', () => {
  assert.equal(still({ ...v, readyState: 0 }), false)
  assert.equal(still({ ...v, readyState: 1 }), false)
  assert.equal(still({ ...v, ended: true }), false)
})

test('the icon: only in screen mode, not when autoplay is blocked', () => {
  assert.equal(pauseSign(true, true, false), true)
  assert.equal(pauseSign(true, false, false), false)
  assert.equal(pauseSign(true, true, true), false)
  assert.equal(pauseSign(false, true, false), false)
})
