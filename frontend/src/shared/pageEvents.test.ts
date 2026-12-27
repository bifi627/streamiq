import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AppError, httpError } from './errors.ts'
import { apiLine, pageLine, tunnelLine, watchBrowser } from './pageEvents.ts'

test('a page change: the path only', () => {
  assert.equal(pageLine('/g/a?q=term'), 'page: /g/a')
  assert.equal(pageLine('/join#token'), 'page: /join')
})

test('a failed API request: method, path, status or error kind', () => {
  assert.equal(
    apiLine('PUT', '/members?x=1', httpError('api', 403, '/members')),
    'api: PUT /members failed: HTTP 403',
  )
  assert.equal(
    apiLine(undefined, '/gateways', new AppError('network', 'detail')),
    'api: GET /gateways failed: network',
  )
  const token = Object.assign(new Error('x'), {
    code: 'auth/network-request-failed',
  })
  assert.equal(
    apiLine('GET', '/me', token),
    'api: GET /me failed: auth/network-request-failed',
  )
  assert.equal(
    apiLine('GET', '/me', new SyntaxError('body')),
    'api: GET /me failed: SyntaxError',
  )
})

test('why a tunnel failed to open; a pin mismatch without its fingerprints', () => {
  assert.equal(
    tunnelLine('g1', new AppError('gateway-offline', 'gateway offline')),
    'tunnel to g1 not opened: gateway-offline: gateway offline',
  )
  assert.equal(
    tunnelLine('g1', new AppError('pin-mismatch', 'pinned abc, got def')),
    'tunnel to g1 not opened: pin-mismatch',
  )
})

test('browser online / offline, page hidden / visible', () => {
  const win = new EventTarget()
  const doc = Object.assign(new EventTarget(), { hidden: true })
  const lines: string[] = []
  watchBrowser(win, doc, (l) => lines.push(l))
  win.dispatchEvent(new Event('offline'))
  win.dispatchEvent(new Event('online'))
  doc.dispatchEvent(new Event('visibilitychange'))
  doc.hidden = false
  doc.dispatchEvent(new Event('visibilitychange'))
  assert.deepEqual(lines, [
    'browser: offline',
    'browser: online',
    'page hidden',
    'page visible',
  ])
})
