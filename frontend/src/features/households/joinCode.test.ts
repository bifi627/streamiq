import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  codeMessage,
  formatCode,
  joinedHousehold,
  RENEW_MS,
  renewIn,
} from './joinCode.ts'
import { AppError, ADMIN_ONLY } from '../../shared/errors.ts'

test('a code reads in two halves', () => {
  assert.equal(formatCode('ABCDEFGH'), 'ABCD-EFGH')
})

test('the household joined is the first membership, none while there is none', () => {
  assert.equal(joinedHousehold(undefined), null)
  assert.equal(joinedHousehold({ memberships: [] }), null)
  const m = { id: 'h1', name: null, role: 'member', members: 2 } as const
  assert.equal(joinedHousehold({ memberships: [m] }), 'h1')
})

test('each refusal gets its own text', () => {
  const e = (status: number) => new AppError('unknown', 'x', { status })
  assert.match(codeMessage(e(404)), /unknown, used or expired/)
  assert.match(codeMessage(e(409)), /already a member/)
  assert.equal(codeMessage(e(403)), ADMIN_ONLY)
  assert.notEqual(codeMessage(e(500)), ADMIN_ONLY)
})

test('renewal counts from the fetch, not from a remount', () => {
  assert.equal(renewIn(0, 0), RENEW_MS)
  assert.equal(renewIn(0, 6 * 60_000), 3 * 60_000) // back on the page at t=6
  assert.equal(renewIn(0, 20 * 60_000), 1000) // overdue: at once
})
