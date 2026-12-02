import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  confirmedDelete,
  deleteRefusal,
  householdsGone,
} from './accountDeletion.ts'

test('the typed word confirms, trimmed and in any case', () => {
  assert.ok(confirmedDelete(' Delete '))
  assert.ok(!confirmedDelete('del'))
  assert.ok(!confirmedDelete(''))
})

test('only the households the user is the last member of go', () => {
  const m = (id: string, members: number) => ({
    id,
    name: id,
    role: 'admin' as const,
    members,
  })
  assert.deepEqual(
    householdsGone([m('home', 1), m('cabin', 3)]).map((h) => h.id),
    ['home'],
  )
})

test('a 409 is the only-admin refusal; anything else is not', () => {
  assert.match(deleteRefusal(409) ?? '', /only admin/)
  assert.equal(deleteRefusal(500), null)
})
