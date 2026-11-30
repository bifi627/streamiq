// Builds and sends a problem report (problem.ts) from this browser's state.
import { diag, diagState, event, mem, recent, run } from './diag'
import { previousParts, type Run } from './previous'
import {
  compatibleOn,
  dataSaver,
  dataSaverOn,
  netInfo,
  quality,
  rawOn,
  tvOn,
} from './settings'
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

async function head() {
  const codecs = await probe().then(describe, (e) => `probe failed: ${e}`)
  const n = diag.tunnel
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
    },
    diagnostics: diagState(),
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
export async function playbackReport(): Promise<Built> {
  const now = Date.now()
  const previous = run.previous(now)
  const last = <T extends { at: number }>(a: T[]) =>
    a.filter((x) => x.at >= now - WINDOW_MS)
  const t = text(
    [...(await head()), `playback: ${diag.playback || 'nothing loaded'}`],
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
export async function diagnosticsReport(report: string): Promise<Built> {
  const previous = run.previous(Date.now())
  const parts = [{ title: 'diagnostics', lines: report.split('\n') }]
  const t = text(await head(), [...previousParts(previous), ...parts])
  return { text: t, previous }
}

/** Sends the report body builds with post (the tunnel to the gateway it goes
 * to); never throws. */
export const sendReport = (
  post: (url: string, body: AddReport) => Promise<unknown>,
  kind: AddReport['kind'],
  body: () => Promise<Built>,
) =>
  send(async () => {
    const r = await body()
    await post(ReportsPath, { kind, text: r.text })
    run.sent(r.previous)
  }, event)
