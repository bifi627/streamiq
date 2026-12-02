import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  answerKey,
  answerLine,
  answered,
  dismiss,
  dismissedIds,
  openCount,
  sortWishes,
  wishActions,
  wishText,
  wishUrl,
  wishesOn,
  type Wish,
} from './wishes.ts'

const wish = (id: string, over: Partial<Wish> = {}): Wish => ({
  id,
  text: id,
  userId: 'me',
  createdAt: '2026-12-01T00:00:00Z',
  state: 'open',
  ...over,
})

test('wishesOn: hidden until an answer; an old gateway (404, no data) never shows them', () => {
  assert.equal(wishesOn(undefined), false)
  assert.equal(wishesOn([]), true)
})

test('sortWishes: open first, each group newest first', () => {
  const ws = [
    wish('old-done', { state: 'done', createdAt: '2026-11-01T00:00:00Z' }),
    wish('old-open', { createdAt: '2026-11-02T00:00:00Z' }),
    wish('new-declined', {
      state: 'declined',
      createdAt: '2026-12-02T00:00:00Z',
    }),
    wish('new-open', { createdAt: '2026-12-01T00:00:00Z' }),
  ]
  assert.deepEqual(
    sortWishes(ws).map((w) => w.id),
    ['new-open', 'old-open', 'new-declined', 'old-done'],
  )
})

test('openCount: admins only, only when some are open', () => {
  const ws = [wish('a'), wish('b'), wish('c', { state: 'done' })]
  assert.equal(openCount(ws, true), 2)
  assert.equal(openCount(ws, false), null)
  assert.equal(openCount([wish('d', { state: 'declined' })], true), null)
  assert.equal(openCount(undefined, true), null)
})

test('answered: my done or declined wishes, not dismissed', () => {
  const ws = [
    wish('open'),
    wish('done', { state: 'done' }),
    wish('declined', { state: 'declined' }),
    wish('theirs', { state: 'done', userId: 'other' }),
    wish('gone', { state: 'done' }),
  ]
  assert.deepEqual(
    answered(ws, 'me', [answerKey(ws[4])]).map((w) => w.id),
    ['done', 'declined'],
  )
  assert.deepEqual(answered(undefined, 'me', []), [])
  assert.deepEqual(answered(ws, undefined, []), [])
})

test('answerLine', () => {
  assert.equal(
    answerLine(wish('x', { text: 'Dune', state: 'done' })),
    '“Dune” is done',
  )
  assert.equal(
    answerLine(wish('x', { text: 'Dune', state: 'declined' })),
    '“Dune” is declined',
  )
})

test('wishText: trimmed; empty or too long is an error', () => {
  assert.deepEqual(wishText('  Dune '), { text: 'Dune' })
  assert.ok('error' in wishText('   '))
  assert.ok('error' in wishText('x'.repeat(201)))
  assert.deepEqual(wishText('😀'.repeat(200)), { text: '😀'.repeat(200) }) // characters, not UTF-16 units
})

test('wishActions: admin answers, reopens, deletes; the requester withdraws only their open one', () => {
  const open = wish('o')
  const done = wish('d', { state: 'done' })
  assert.deepEqual(wishActions(open, 'x', true), {
    answer: true,
    reopen: false,
    remove: true,
  })
  assert.deepEqual(wishActions(done, 'x', true), {
    answer: false,
    reopen: true,
    remove: true,
  })
  assert.deepEqual(wishActions(open, 'me', false), {
    answer: false,
    reopen: false,
    remove: true,
  })
  assert.deepEqual(wishActions(done, 'me', false), {
    answer: false,
    reopen: false,
    remove: false,
  })
  assert.deepEqual(wishActions(open, 'other', false), {
    answer: false,
    reopen: false,
    remove: false,
  })
})

test('dismiss: per gateway, prunes ids the gateway dropped; bad storage reads as none', () => {
  const m = new Map<string, string>()
  const store = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  }
  m.set('streamiq.wishes.dismissed.g1', '["dropped"]')
  const ws = [wish('a'), wish('b')]
  const [a, b] = ws.map(answerKey)
  assert.deepEqual(dismiss(store, 'g1', a, ws), [a])
  assert.deepEqual(dismiss(store, 'g1', b, ws), [a, b])
  assert.deepEqual(dismissedIds(store, 'g1'), [a, b])
  // reopened and answered again: a new answer, the old dismissal pruned
  const again = [{ ...ws[0], closedAt: '2026-12-03T00:00:00Z' }, ws[1]]
  assert.deepEqual(answered(again, 'me', [a, b]), [])
  assert.deepEqual(
    answered(
      again.map((w) => ({ ...w, state: 'done' })),
      'me',
      [a, b],
    ).map((w) => w.id),
    ['a'],
  )
  assert.deepEqual(dismissedIds(store, 'g2'), [])
  m.set('streamiq.wishes.dismissed.g2', 'not json')
  assert.deepEqual(dismissedIds(store, 'g2'), [])
  const full = {
    ...store,
    setItem: () => {
      throw new Error('quota')
    },
  }
  assert.deepEqual(dismiss(full, 'g1', a, ws), [a, b])
})

test('wishUrl encodes the id', () => {
  assert.equal(wishUrl('a/b'), '/streamiq/wishes/a%2Fb')
})
