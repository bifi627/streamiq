import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Report } from '../../generated/history'
import { copyable, gatewaySide, reportsPath, withReports } from './reports.ts'

const r: Report = {
  id: '1',
  gatewayId: 'g1',
  at: '2026-11-28T20:00:00Z',
  userId: null,
  device: 'Mi TV',
  deviceKey: 'fp',
  tunnel: 's1',
  route: 'relay',
  kind: 'playback',
  gatewayVersion: '1.4.0',
  health: {
    at: '2026-11-28T20:00:00Z',
    jellyfinReachable: true,
    jellyfinVersion: '10.11.2',
    gatewayVersion: '1.4.0',
    tunnels: 1,
    transcodes: 1,
    cpu: 41.6,
    memory: null,
  },
  text: 'StreamIQ problem report\nbuild: abc',
}

test('reports: an admin reads the household, a gateway without any is no list', () => {
  assert.equal(reportsPath(true), '/streamiq/reports?scope=household')
  assert.equal(reportsPath(false), '/streamiq/reports')
  assert.deepEqual(
    withReports([
      { id: 'a', name: 'A', reports: [] },
      { id: 'b', name: 'B', reports: [r] },
    ]).map((g) => g.id),
    ['b'],
  )
})

test("the gateway's side, and Copy takes it with the text", () => {
  const side = gatewaySide(r, 'Den')
  assert.match(side, /^gateway: Den 1\.4\.0\n/)
  assert.match(side, /from Mi TV\n/)
  assert.match(side, /\ntunnel: s1 \(relayed\)\n/)
  assert.match(
    side,
    /health at receipt: Jellyfin reachable 10\.11\.2 · transcodes 1 · CPU 42 % · memory \?$/,
  )
  assert.equal(copyable(r, 'Den'), `${side}\n\n${r.text}`)
  assert.match(
    gatewaySide(
      { ...r, route: '', health: { ...r.health, jellyfinReachable: false } },
      'Den',
    ),
    /\(\?\)\nhealth at receipt: Jellyfin unreachable/,
  )
})
