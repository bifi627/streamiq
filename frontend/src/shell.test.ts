import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  chromeless,
  libraryTarget,
  screenTarget,
  startupPick,
  TAB_TO,
  tabs,
} from './shell.ts'

test('tabs: three with Library in the middle, TV keeps Library + Settings, no household keeps Household', () => {
  assert.deepEqual(tabs(false, false), ['gateways', 'library', 'settings'])
  assert.deepEqual(tabs(true, false), ['library', 'settings'])
  assert.deepEqual(tabs(false, true), ['household', 'settings'])
  assert.deepEqual(tabs(true, true), ['settings'])
})

test('tabs: Photos after Library while the gateway has a photo library (#1018)', () => {
  assert.deepEqual(tabs(false, false, true), [
    'gateways',
    'library',
    'photos',
    'settings',
  ])
  assert.deepEqual(tabs(true, false, true), ['library', 'photos', 'settings'])
  assert.deepEqual(tabs(false, true, true), ['household', 'settings'])
})

test('no household: the Household tab opens a households page (the no-household screen)', () => {
  assert.equal(TAB_TO.household, '/settings/households')
})

test('libraryTarget: open, else last if listed, else first online, else first', () => {
  const up = (id: string) => ({ id, online: true })
  const down = (id: string) => ({ id, online: false })
  const both = [down('a'), up('b')]
  assert.equal(libraryTarget('x', 'a', both), 'x')
  assert.equal(libraryTarget(undefined, 'a', both), 'a')
  assert.equal(libraryTarget(undefined, 'gone', both), 'b')
  assert.equal(libraryTarget(undefined, null, both), 'b')
  assert.equal(libraryTarget(undefined, null, [down('a'), down('b')]), 'a')
  assert.equal(libraryTarget(undefined, null, []), null)
})

test('startupPick: / prefers online, last used first; then last used, then the first', () => {
  const g = (id: string, online: boolean) => ({ id, online })
  const pick = (
    path: string,
    last: string | null,
    list: ReturnType<typeof g>[],
  ) => {
    const { auto, pick: p } = startupPick(path, last, list)
    return `${p?.id} ${p?.why}${auto ? ' auto' : ''}`
  }
  const mixed = [g('off', false), g('on', true), g('on2', true)]
  const down = [g('a', false), g('b', false)]
  for (const path of ['/', '/?debug', '/g/off', '/g/off/', '/g/off?q=x']) {
    assert.equal(pick(path, 'on2', mixed), 'on2 last used auto', path)
    assert.equal(pick(path, 'off', mixed), 'on first online auto', path)
    assert.equal(pick(path, null, mixed), 'on first online auto', path)
  }
  assert.equal(pick('/', 'b', down), 'b last used auto')
  assert.equal(pick('/', 'gone', down), 'a first listed auto')
  assert.equal(pick('/g/a', 'b', down), 'b last used auto')
  assert.equal(pick('/', null, []), 'undefined undefined auto')
  // The URL decides: an online home, anything below a gateway, an unlisted one.
  assert.equal(pick('/g/on2', 'on', mixed), 'on2 URL')
  for (const p of ['i/1', 'play/1', 'photos', 'screen', 'remote/1', 'history'])
    assert.equal(pick(`/g/off/${p}`, 'on', mixed), 'off URL', p)
  assert.equal(pick('/g/gone', 'on', mixed), 'gone URL')
  // Any other page: libraryTarget's order.
  assert.equal(pick('/gateways', 'off', mixed), 'off last used')
})

test('chromeless: only the player', () => {
  assert.equal(chromeless('/g/x/play/y'), true)
  assert.equal(chromeless('/g/x/i/y'), false)
  assert.equal(chromeless('/g/x/screen'), false)
})

test('screenTarget: TV mode with an active gateway, not on its screen page', () => {
  assert.equal(screenTarget(true, 'a', '/library'), 'a')
  assert.equal(screenTarget(false, 'a', '/library'), null)
  assert.equal(screenTarget(true, null, '/settings'), null)
  assert.equal(screenTarget(true, 'a', '/g/a/screen'), null)
})
