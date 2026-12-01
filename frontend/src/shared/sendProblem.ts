// Builds and sends a problem report (problem.ts) from this browser's state.
import { diag, diagState, event, mem, recent, run, tunnelCounts } from './diag'
import { tunnelJson } from './tunnel'
import { previousParts, type Run } from './previous'
import {
  compatibleOn,
  dataSaver,
  dataSaverOn,
  netInfo,
  quality,
  rawOn,
  tvOn,
  untrustedOn,
} from './settings'
import { forcedOf } from '../features/pairing/connect'
import { forcedLabel } from '../features/pairing/relay'
import { describe, probe } from '../features/player/profile'
import {
  WINDOW_MS,
  eventLine,
  identity,
  requestLines,
  sampleLines,
  send,
  text,
} from './problem'
import { ReportsPath, type AddReport } from '../generated/history'

declare const __BUILD__: string // vite.config.ts

const SAVER = { auto: 'Automatic', on: 'On', off: 'Off' } as const

/** The head of a report sent over pc: its totals are pc's tunnel. */
async function head(pc: RTCPeerConnection) {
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

/** The player's report: what plays, the run before this page load, then the
 * last 5 minutes. */
export async function playbackReport(pc: RTCPeerConnection): Promise<Built> {
  const now = Date.now()
  const previous = run.previous(now)
  const last = <T extends { at: number }>(a: T[]) =>
    a.filter((x) => x.at >= now - WINDOW_MS)
  const t = text(
    [...(await head(pc)), `playback: ${diag.playback || 'nothing loaded'}`],
    [
      ...previousParts(previous),
      {
        title: 'samples, every 2 s',
        lines: sampleLines(last(recent.samples)),
      },
      { title: 'events', lines: last(recent.events).map(eventLine) },
      { title: 'tunnel requests', lines: requestLines(last(recent.reqs)) },
    ],
  )
  return { text: t, previous }
}

/** /diagnostics' report, led by the identity block and the previous run. */
export async function diagnosticsReport(
  report: string,
  pc: RTCPeerConnection,
): Promise<Built> {
  const previous = run.previous(Date.now())
  const parts = [{ title: 'diagnostics', lines: report.split('\n') }]
  const t = text(await head(pc), [...previousParts(previous), ...parts])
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
