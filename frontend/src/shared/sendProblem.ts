// Builds and sends a problem report (problem.ts) from this browser's state.
import { diag, diagState, event, mem, recent, run, tunnelCounts } from './diag'
import { tunnelJson } from './tunnel'
import { previousParts, type Run } from './previous'
import { queryClient } from './query'
import { startupChoice } from './startup'
import { healthLine, pairingLine, storedLines } from './storageReport'
import {
  compatibleOn,
  dataSaver,
  dataSaverOn,
  lastGateway,
  netInfo,
  quality,
  rawOn,
  tvOn,
  untrustedOn,
} from './settings'
import { forcedOf } from '../features/pairing/connect'
import { forcedLabel } from '../features/pairing/relay'
import { getPin, hasClientKey, tryStore } from '../features/pairing/store'
import { describe, probe } from '../features/player/profile'
import {
  MAX_BYTES,
  WINDOW_MS,
  eventLine,
  identity,
  requestLines,
  sampleLines,
  send,
  text,
  type Part,
} from './problem'
import type { Gateway } from '../generated/gateways'
import { ReportsPath, type AddReport } from '../generated/history'

declare const __BUILD__: string // vite.config.ts

const SAVER = { auto: 'Automatic', on: 'On', off: 'Off' } as const

/** This page load's gateway choice, as its report lines. */
export const startup = startupChoice(location.pathname, lastGateway())

/** The active household's gateways: the only ids a report names. */
const gatewayIds = () =>
  (queryClient.getQueryData<Gateway[]>(['gateways']) ?? []).map((g) => g.id)

async function tryCache() {
  const name = 'streamiq-probe'
  await (await caches.open(name)).put('/probe', new Response('1'))
  await caches.delete(name)
}

/** The identity block, the gateway choice, then storage and pairing. */
async function head(pc: RTCPeerConnection) {
  const ids = gatewayIds()
  const s = navigator.storage as StorageManager | undefined // none on plain http
  const [who, health, pairing] = await Promise.all([
    identityOf(pc),
    healthLine({
      local: () => localStorage,
      indexedDB: tryStore,
      cache: typeof caches === 'undefined' ? undefined : tryCache,
      persisted: s?.persisted && (() => s.persisted()),
      estimate: s?.estimate && (() => s.estimate()),
    }),
    pairingLine(
      { key: hasClientKey, pin: async (id) => !!(await getPin(id)) },
      ids,
    ),
  ])
  return [
    ...who,
    ...startup.lines(lastGateway(), ids),
    health,
    ...storedLines(() => localStorage, ids, Date.now()),
    pairing,
  ]
}

/** The identity block of a report sent over pc: its totals are pc's tunnel. */
async function identityOf(pc: RTCPeerConnection) {
  const codecs = await probe().then(describe, (e) => `probe failed: ${e}`)
  const n = tunnelCounts(pc)
  const heap = mem()
  return identity({
    at: new Date(),
    totals: {
      uptimeMs: performance.now(),
      tunnel: n && { ageMs: Date.now() - n.at, ...n },
      heap,
    },
    build: __BUILD__,
    browser: navigator.userAgent,
    screen: `${screen.width}x${screen.height} @${devicePixelRatio}x, window ${innerWidth}x${innerHeight}`,
    codecs,
    settings: {
      quality: quality(),
      compatible: compatibleOn(),
      dataSaver: SAVER[dataSaver()],
      saving: dataSaverOn(),
      raw: rawOn(),
      tv: tvOn(),
      untrusted: untrustedOn(),
    },
    diagnostics: diagState(),
    forced: forcedLabel(forcedOf(pc)),
    network: netInfo(),
    memory: {
      heap,
      deviceGB: (navigator as { deviceMemory?: number }).deviceMemory,
    },
    page: location.pathname,
  })
}

/** A report's text and the previous run it carries (sendReport drops that run
 * once sent). */
export type Built = { text: string; previous?: Run }

const last = <T extends { at: number }>(a: T[], now: number) =>
  a.filter((x) => x.at >= now - WINDOW_MS)

const recentParts = (now: number): Part[] => [
  {
    title: 'events',
    lines: last(recent.events, now).map(eventLine),
    cutFirst: true,
  },
  {
    title: 'tunnel requests',
    lines: requestLines(last(recent.reqs, now)),
    cutFirst: true,
  },
]

const render = (lines: string[], parts: Part[]) =>
  text(lines, parts, MAX_BYTES, gatewayIds())

/** The player's report: what plays, the run before this page load, then the
 * last 5 minutes. */
export async function playbackReport(pc: RTCPeerConnection): Promise<Built> {
  const now = Date.now()
  const previous = run.previous(now)
  const t = render(
    [...(await head(pc)), `playback: ${diag.playback || 'nothing loaded'}`],
    [
      ...previousParts(previous),
      {
        title: 'samples, every 2 s',
        lines: sampleLines(last(recent.samples, now)),
      },
      ...recentParts(now),
    ],
  )
  return { text: t, previous }
}

/** /diagnostics' report: the head, the previous run, the page's own report, then
 * the last 5 minutes. */
export async function diagnosticsReport(
  report: string,
  pc: RTCPeerConnection,
): Promise<Built> {
  const now = Date.now()
  const previous = run.previous(now)
  const t = render(await head(pc), [
    ...previousParts(previous),
    { title: 'diagnostics', lines: report.split('\n') },
    ...recentParts(now),
  ])
  return { text: t, previous }
}

/** Sends the report body builds over the tunnel `on` lends (to the gateway it
 * goes to); never throws. */
export const sendReport = (
  on: (f: (pc: RTCPeerConnection) => Promise<void>) => Promise<unknown>,
  kind: AddReport['kind'],
  body: (pc: RTCPeerConnection) => Promise<Built>,
) =>
  send(
    () =>
      on(async (pc) => {
        const r = await body(pc)
        await tunnelJson(pc, ReportsPath, {
          kind,
          text: r.text,
        } satisfies AddReport)
        run.sent(r.previous)
      }),
    event,
  )
