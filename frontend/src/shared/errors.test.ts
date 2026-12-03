import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  AppError,
  brokerClosed,
  brokerError,
  describe,
  primaryAction,
  httpError,
  isKind,
  relayMessage,
  renameMessage,
  toAppError,
  type Kind,
} from './errors.ts'
import { message } from './i18n.ts'
import { GatewayOffline } from '../generated/protocol.ts'

test('broker socket: closed before open is unreachable, after is a drop', () => {
  assert.equal(brokerClosed(false).kind, 'broker-unreachable')
  assert.equal(brokerClosed(true).kind, 'broker-lost')
  assert.equal(brokerClosed(true, {}, 'gateway gone').kind, 'gateway-offline')
  assert.equal(
    brokerClosed(true, {}, 'gateway revoked').kind,
    'gateway-removed',
  )
  // The broker's refusals of the auth frame, before or after open alike.
  for (const opened of [false, true]) {
    const kind = (reason: string) => brokerClosed(opened, {}, reason).kind
    assert.equal(kind('unauthorized'), 'unauthorized')
    assert.equal(kind('no household'), 'no-household')
    assert.equal(kind('rate limited'), 'rate-limited')
    assert.equal(kind('server error'), 'broker-lost') // a DB blip: Retry, not sign-out
  }
  // Neither is a refusal the user can act on: a slow token fetch, a client bug.
  assert.equal(brokerClosed(true, {}, 'auth first').kind, 'broker-lost')
  assert.equal(brokerClosed(true, {}, 'auth timeout').kind, 'broker-lost')
  assert.equal(brokerClosed(false, {}, 'whatever').kind, 'broker-unreachable')
  assert.equal(brokerClosed(true, {}, 'toString').kind, 'broker-lost')
})

test('broker error text', () => {
  assert.equal(
    brokerError('gateway offline or unknown').kind,
    'gateway-offline',
  )
  assert.equal(brokerError('gateway busy').kind, 'gateway-busy')
  assert.equal(brokerError('something new').kind, 'unknown')
  // By equality: a reworded text is unknown, not offline.
  assert.equal(brokerError('gateway offline').kind, 'unknown')
})

test('HTTP status → kind, by who answered', () => {
  const k = (via: 'api' | 'tunnel', s: number) => httpError(via, s, '/x').kind
  assert.equal(k('api', 401), 'unauthorized')
  assert.equal(k('api', 403), 'admin-only')
  assert.equal(k('api', 500), 'http')
  assert.equal(k('tunnel', 403), 'http') // a refused Jellyfin path, not a role
  assert.equal(k('tunnel', 401), 'http')
  assert.equal(k('tunnel', 502), 'media-server-down')
  assert.equal(k('tunnel', 503), 'media-server-down')
  assert.equal(k('tunnel', 404), 'http')
  assert.equal(k('tunnel', 500), 'http') // the gateway's own failure
  assert.equal(k('api', 502), 'http') // only the gateway's 502 means Jellyfin
  const e = httpError('tunnel', 404, '/streamiq/status')
  assert.equal(e.context.status, 404)
  assert.equal(e.message, '/streamiq/status → HTTP 404')
})

test('rename form: a gateway 500 names the gateway, never the media server', () => {
  const m = (s: number) =>
    renameMessage(httpError('tunnel', s, '/streamiq/name'))
  assert.equal(m(500), "The gateway couldn't save the name; see its log.")
  assert.equal(m(404), 'This gateway is too old to rename: update it.')
  assert.equal(m(400), 'Use 1–100 characters, no control characters.')
  assert.equal(m(403), 'The request failed. Try again.')
})

test('relay switch: an old gateway (404) is told to update', () => {
  const m = (s: number) =>
    relayMessage(httpError('tunnel', s, '/streamiq/relay'))
  assert.equal(m(404), 'This gateway is too old for this setting: update it.')
  assert.equal(m(403), 'The request failed. Try again.')
})

test('toAppError keeps AppErrors and wraps the rest as unknown', () => {
  const a = new AppError('not-paired', 'x')
  assert.equal(toAppError(a), a)
  assert.equal(toAppError(new Error('boom')).kind, 'unknown')
  assert.equal(toAppError(new Error('boom')).message, 'boom')
  assert.equal(toAppError('str').message, 'str')
})

test('isKind: only an AppError of that kind', () => {
  assert.equal(isKind(new AppError('not-paired', 'x'), 'not-paired'), true)
  assert.equal(isKind(new AppError('http', 'x'), 'not-paired'), false)
  assert.equal(isKind(new Error('not-paired'), 'not-paired'), false)
  assert.equal(isKind(undefined, 'not-paired'), false)
})

test('every kind: a message and the buttons it shows', () => {
  const actions: Record<Kind, string[]> = {
    'broker-unreachable': ['retry'],
    'broker-lost': ['retry'],
    'no-household': ['reload'],
    'rate-limited': ['reload'], // the budget is per socket
    'gateway-offline': ['retry', 'gateways'],
    'gateway-removed': ['gateways'],
    'gateway-busy': ['retry'],
    'ice-failed': ['retry'],
    'direct-only': ['retry'],
    'untrusted-no-tls': ['retry'],
    'untrusted-relay-off': ['retry', 'gateways'], // retry: after the relay is back on (no Gateways page on a TV)
    'not-paired': ['pair'],
    'pin-mismatch': ['pair'],
    'code-mismatch': ['pair'],
    'gateway-refused': ['gateways'],
    'tunnel-lost': ['retry'],
    'invite-invalid': ['gateways'],
    'last-admin': [],
    'admin-only': [], // retry can't help a 403
    'media-server-down': ['retry'],
    unauthorized: ['sign-in'],
    http: ['retry'],
    network: ['retry'],
    playback: [],
    unknown: ['retry'],
  }
  for (const [k, a] of Object.entries(actions) as [Kind, string[]][]) {
    const d = describe(new AppError(k, 'd'))
    assert.ok(d.message, k)
    assert.deepEqual(d.actions, a, k)
    // Only a possibly impersonated gateway is loud.
    assert.equal(d.loud, k === 'pin-mismatch' || undefined, k)
  }
  // The button: retry before sign-in before reload; links never.
  assert.equal(primaryAction(['gateways', 'retry']), 'retry')
  assert.equal(primaryAction(['reload', 'sign-in']), 'sign-in')
  assert.equal(primaryAction(['reload']), 'reload')
  assert.equal(primaryAction(['gateways', 'pair']), undefined)
  // playback: the player's own wording
  assert.equal(describe(new AppError('playback', 'decode')).message, 'decode')
})

test('the texts that say what to do next (#356)', () => {
  const texts: Partial<Record<Kind, string>> = {
    'no-household':
      "You're no longer in a household. Reload to create or join one.",
    http: 'The request failed. Try again.',
    network: "Couldn't reach StreamIQ. Are you offline?",
    unknown: 'Something went wrong. Try again.',
    'rate-limited': 'Too many requests. Reload the page to continue.',
    'broker-unreachable':
      "Couldn't reach StreamIQ. Wait a minute and try again.",
  }
  for (const [k, text] of Object.entries(texts) as [Kind, string][])
    assert.equal(describe(new AppError(k, 'd')).message, text, k)
})

test('describe() speaks the map; the AppError message stays the English detail', () => {
  const e = brokerError(GatewayOffline)
  assert.equal(describe(e).message, message('en', 'error.gatewayOffline'))
  assert.equal(
    message('de', 'error.gatewayOffline'),
    'Das Gateway ist offline.',
  )
  assert.equal(e.message, GatewayOffline)
})
