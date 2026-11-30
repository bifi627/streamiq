import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Report } from '../../generated/history'
import {
  copyable,
  gatewayLog,
  gatewaySide,
  reportPath,
  reportSize,
  reportsPath,
  withReports,
} from './reports.ts'
import { logLine, zone } from './logLine.ts'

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
  log: null,
  textBytes: null,
  logLines: null,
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

test("an admin's report: Copy ends with the gateway's log lines, compact", () => {
  const log = [
    '{"time":"2026-11-30T18:40:25.123Z","level":"INFO","msg":"gateway: tunnel -> 204","session":"s1"}',
    'not a record',
  ]
  assert.equal(gatewayLog(r), '')
  assert.equal(gatewayLog({ ...r, log: [] }), '')
  assert.equal(
    gatewayLog({ ...r, log }),
    `gateway log (2, ${zone(r.at)}):\n${logLine(log[0])}\nnot a record`,
  )
  assert.equal(
    copyable({ ...r, log }, 'Den'),
    `${gatewaySide(r, 'Den')}\n\n${r.text}\n\n${gatewayLog({ ...r, log })}`,
  )
})

test('one report by id, under the same scope', () => {
  assert.equal(
    reportPath(true, 'a b'),
    '/streamiq/reports?scope=household&id=a%20b',
  )
  assert.equal(reportPath(false, '1'), '/streamiq/reports?id=1')
})

test("a row's sizes: KB (at least 1) and the log lines it may read", () => {
  assert.equal(
    reportSize({ ...r, textBytes: 12_300, logLines: 480 }),
    '12 KB · 480 log lines',
  )
  assert.equal(
    reportSize({ ...r, textBytes: 100, logLines: 1 }),
    '1 KB · 1 log line',
  )
  assert.equal(reportSize(r), '1 KB') // a member's: no lines
})
