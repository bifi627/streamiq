import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startupChoice } from './startup.ts'

const g = (id: string, online: boolean) => ({
  id,
  name: `Name ${id}`,
  online,
  lastSeenAt: online ? '2026-12-27T10:00:00Z' : null,
})
const picked = (
  path: string,
  last: string | null,
  list: ReturnType<typeof g>[],
) => {
  const s = startupChoice(path, last)
  s.listed(list)
  return s.lines(last, []).find((l) => l.startsWith('picked:'))
}

test('the choice of the page load stays after a switch and a new list', () => {
  const s = startupChoice('/?q=secret', 'old')
  s.listed([g('old', false), g('new', true)])
  s.listed([g('old', true)])
  assert.deepEqual(s.lines('new', ['old', 'new']), [
    'opened: /',
    'last used gateway at page load: old',
    'gateway at page load: old "Name old" offline · last seen never',
    'gateway at page load: new "Name new" online · last seen 2026-12-27T10:00:00Z',
    'picked: new (first online)',
    'last used gateway now: new',
  ])
  assert.equal(
    s.lines('added', ['added']).at(-1),
    'last used gateway now: added',
  )
})

test('every reason', () => {
  const list = [g('a', false), g('b', true)]
  assert.equal(picked('/g/a/i/1', 'b', list), 'picked: a (URL)')
  assert.equal(picked('/g/a', 'a', list), 'picked: b (first online)')
  assert.equal(picked('/', 'b', list), 'picked: b (last used)')
  assert.equal(picked('/gateways', 'a', list), 'picked: a (last used)')
  assert.equal(picked('/', null, list), 'picked: b (first online)')
  assert.equal(picked('/', null, [list[0]]), 'picked: a (first listed)')
  assert.equal(picked('/', null, []), 'picked: none')
})

test("another household's gateway is never named", () => {
  const s = startupChoice('/', 'foreign')
  assert.doesNotMatch(s.lines('foreign', []).join('\n'), /foreign/) // no list yet
  s.listed([g('a', true)])
  assert.doesNotMatch(s.lines('foreign', ['a']).join('\n'), /foreign/)
  assert.equal(
    picked('/g/foreign', null, [g('a', true)]),
    "picked: not in this household's list (URL)",
  )
})
