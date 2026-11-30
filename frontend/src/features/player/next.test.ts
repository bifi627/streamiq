import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cardKey, nextButton, secondsLeft } from './next.ts'

test('the bar\'s "Next episode": the last 3 min only', () => {
  assert.equal(nextButton(0, 1800), false)
  assert.equal(nextButton(1619, 1800), false)
  assert.equal(nextButton(1620, 1800), true)
  assert.equal(nextButton(1800, 1800), true)
  assert.equal(nextButton(0, 10), true) // shorter than 3 min: from the start
  assert.equal(nextButton(0, 0), false) // duration unknown yet
})

test('the countdown: 10 s in whole seconds, never below 0', () => {
  assert.equal(secondsLeft(1000, 1000), 10)
  assert.equal(secondsLeft(1000, 1999), 10)
  assert.equal(secondsLeft(1000, 2000), 9)
  assert.equal(secondsLeft(1000, 11_000), 0)
  assert.equal(secondsLeft(1000, 60_000), 0)
})

test("the card's keys: Back cancels, arrows switch, OK activates", () => {
  assert.equal(cardKey(true, 'Escape'), 'cancel')
  assert.equal(cardKey(false, 'ArrowLeft'), 'other')
  assert.equal(cardKey(false, 'ArrowDown'), 'other')
  assert.equal(cardKey(false, 'Enter'), 'activate')
  assert.equal(cardKey(false, ' '), 'activate')
  assert.equal(cardKey(false, 'f'), null)
})
