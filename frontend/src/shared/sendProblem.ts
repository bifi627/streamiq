// Builds and sends a problem report (problem.ts) from this browser's state.
import { diag, diagState, event, mem, recent } from './diag'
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
  requestLine,
  sampleLine,
  send,
  text,
} from './problem'
import { ReportsPath, type AddReport } from '../generated/history'

declare const __BUILD__: string // vite.config.ts

const SAVER = { auto: 'Automatic', on: 'On', off: 'Off' } as const

async function head() {
  const codecs = await probe().then(describe, (e) => `probe failed: ${e}`)
  return identity({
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
      heap: mem(),
      deviceGB: (navigator as { deviceMemory?: number }).deviceMemory,
    },
    page: location.pathname,
  })
}

/** The player's report: what plays, then the last 5 minutes. */
export async function playbackReport() {
  const since = Date.now() - WINDOW_MS
  const last = <T extends { at: number }>(a: T[]) =>
    a.filter((x) => x.at >= since)
  return text(
    [...(await head()), `playback: ${diag.playback || 'nothing loaded'}`],
    [
      {
        title: 'samples, every 2 s',
        lines: last(recent.samples).map(sampleLine),
      },
      { title: 'events', lines: last(recent.events).map(eventLine) },
      { title: 'tunnel requests', lines: last(recent.reqs).map(requestLine) },
    ],
  )
}

/** /diagnostics' report, led by the identity block. */
export const diagnosticsReport = async (report: string) =>
  text(await head(), [{ title: 'diagnostics', lines: report.split('\n') }])

/** Sends body with post (the tunnel to the gateway it goes to); never throws. */
export const sendReport = (
  post: (url: string, body: AddReport) => Promise<unknown>,
  body: () => Promise<AddReport>,
) => send(async () => post(ReportsPath, await body()), event)
