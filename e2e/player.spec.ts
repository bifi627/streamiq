// The player, on a paired browser with its own gateway (fixtures.ts
// `paired`): the privacy badge (+ inline fullscreen's title), the profile line, the deep link (inline + the old /play/) + Back key,
// the bar's controls, the clock and ±10 s while a resume loads, the OS media controls, volume, quality, a dropped tunnel (+ one that says connected but opens no channel), compatible mode (+ the transcode report), Auto on a slow link, the
// speed test's cache and Off setting, data saver, audio, auto audio, subtitles, next episode (+ its countdown card at the end), Report a problem (+ the previous run after a reload, the error screen's Send report), the back buffer, a seek back outside it, TV mode's forward budget and full-viewport page (+ its error, Press play and the dock), the transmux worker, the polls and bar writes a hidden bar pauses, and no diagnostics work while it is off. Per-device settings
// are arranged in localStorage before the app loads (their toggles on /settings/playback are
// shell.spec's). Movies → clip → Play and the Resume spot are smoke.spec's;
// Play on TV is the screen spec's, rung choice and decisions profile.test.ts's.
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import {
  appUrl,
  bursts,
  countBursts,
  exitInline,
  fillsScreen,
  holdRequests,
  keepPcs,
  openDock,
  openGateway,
  openLibrary,
  pitch,
  problemReports,
  toEnd,
  videoTime,
  viaTunnel,
  type User,
} from './helpers.ts'
import { must } from './must.ts'

const CLIP = 'streamiq e2e clip' // 30 s, 360p H.264, English 440 Hz + German 880 Hz, .en.srt
/** hls.js's transmux worker file (hls.ts workerPath). */
const WORKER = /\/hls\.worker(-[\w-]+)?\.js$/
const LONG = 'streamiq e2e long' // 120 s, 180p H.264 + AAC
/** LONG's segment length, s: Jellyfin's 6 s, cut at its 3 s keyframes (stack.ts). */
const SEGMENT = 6
/** The diagnostics panel's flag (diag.ts): the dock with the player's log. */
const DIAG = { 'streamiq.debug': '1' }

/** Sets localStorage before every load of p (settings.ts / diag.ts keys), then
 * reloads it: the next playback reads them. */
async function arrange(p: Page, items: Record<string, string>) {
  await p.addInitScript((s) => {
    for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v)
  }, items)
  await p.reload()
}

/** From /gateways: library → Movies → name → Play, until it plays past secs. */
async function play(p: Page, name = CLIP, secs = 1) {
  await openLibrary(p)
  await p.getByRole('button', { name: /Movies/ }).click()
  await p.getByRole('button', { name }).click()
  await p.getByRole('button', { name: /^(Play|Resume)$/ }).click()
  await expect
    .poll(() => videoTime(p), { timeout: 30_000 })
    .toBeGreaterThan(secs)
}

/** Pins the gateway → client link at mbps before p's next load: the bursts
 * fail, so Auto uses the stored hint (speed.ts's key) instead of a measurement
 * that load can slow down. */
async function pinLink(p: Page, user: User, mbps: number) {
  const [g] = await user.api<{ id: string }[]>('/gateways')
  await p.addInitScript(
    ([id, v]) => {
      const create = RTCPeerConnection.prototype.createDataChannel
      RTCPeerConnection.prototype.createDataChannel = function (label, o) {
        if (label.startsWith('req:/streamiq/burst')) throw new Error('pinned')
        return create.call(this, label, o)
      }
      const type = (navigator as { connection?: { type?: string } }).connection
        ?.type
      localStorage.setItem(`streamiq.speed:${id}:direct:${type ?? '?'}`, v)
    },
    [g.id, String(mbps)],
  )
}

const menu = (p: Page) =>
  p.getByRole('button', { name: 'Playback options' }).click()

/** The browser's name for a language code (labels use its locale). */
const language = (p: Page, code: string) =>
  p.evaluate(
    (c) => new Intl.DisplayNames(undefined, { type: 'language' }).of(c) ?? c,
    code,
  )

test('privacy badge (#205, #428, #896): On your network, never leaves the house; inline only in fullscreen @player', async ({
  paired,
}) => {
  const { page } = paired
  await play(page)
  const player = page.locator('.player')
  const name = player.getByRole('heading', { name: CLIP })
  const badge = player.getByRole('button', { name: 'On your network' })
  // Inline: the page's title row and the shell's badge stand for them...
  await expect(name).toBeHidden()
  await expect(badge).toBeHidden()
  await expect(
    player.getByRole('button', { name: 'Back', exact: true }),
  ).toHaveCount(0)
  // ...except in fullscreen, where neither is visible.
  await player.getByRole('button', { name: 'Fullscreen' }).click()
  await expect(name).toBeVisible()
  await expect(badge).toBeVisible()
  await player.getByRole('button', { name: 'Exit fullscreen' }).click()
  await expect(badge).toBeHidden() // rendered by now: hidden, not still loading
  await expect(name).toBeHidden()
  // The player page: both, always.
  await page.goto(page.url().replace(/\/i\/[^?]+\?play=/, '/play/'))
  await expect(name).toBeVisible()
  const explain = player.getByText(/never leaves the house/)
  await badge.focus() // focus alone shows the line, outside TV mode too
  await expect(explain).toBeVisible()
  await badge.blur()
  await expect(explain).toBeHidden()
  await badge.click()
  await expect(
    player.getByText(/end-to-end encrypted · never leaves the house/),
  ).toBeVisible() // same host: the gateway sees the browser on its own subnet
})

test("profile line (#115): the probe and Jellyfin's decision in the dock @player", async ({
  paired,
}) => {
  const { page } = paired
  await arrange(page, DIAG)
  await play(page)
  await openDock(page)
  await expect(page.getByText(/probe: h264 .* L\d/)).toBeVisible()
  await expect(
    page.getByText(/jellyfin: video remux \(h264\) · audio copy/),
  ).toBeVisible()
})

test('deep link: ?play=<id> reloads at the saved position; the old /play/<id> and its Back key in a new tab @player', async ({
  paired,
}) => {
  const { page } = paired
  await play(page, CLIP, 3)
  await expect(page).toHaveURL(/\/i\/([^/?]+)\?play=\1$/) // inline on the movie's page
  // Pause and a seek to a later second save the position (each a
  // `req:/UserItems/<id>/UserData` channel; the seek's second is always new, so
  // at least one saves): wait for one, or the reload could cut it off. Either
  // one saved 3 s or later. Answered = the response's EOF message arrived; not
  // the channel's `close`, which sometimes never fired (cause unproven).
  await page.evaluate(() => {
    const w = window as unknown as { saved: number }
    w.saved = 0
    const make = RTCPeerConnection.prototype.createDataChannel
    RTCPeerConnection.prototype.createDataChannel = function (l, o) {
      const dc = make.call(this, l, o)
      if (l.endsWith('/UserData'))
        dc.addEventListener('message', (e) => {
          if (typeof e.data === 'string' && JSON.parse(e.data).eof) w.saved++
        })
      return dc
    }
  })
  await page.locator('video').evaluate((v: HTMLVideoElement) => {
    v.pause()
    v.currentTime = Math.floor(v.currentTime) + 2
  })
  await page.waitForFunction(
    () => (window as unknown as { saved: number }).saved > 0,
    undefined,
    { timeout: 15_000 },
  )
  // Deep link: tunnel → item by ID → its first frame at the saved position.
  await page.reload()
  await expect
    .poll(() => videoTime(page), { timeout: 30_000 })
    .toBeGreaterThanOrEqual(0)
  expect(await videoTime(page)).toBeGreaterThan(2.5)

  // The player page's old link in a new tab (no in-app history): Back goes
  // to the item's folder.
  const tab = await page.context().newPage()
  await tab.goto(page.url().replace(/\/i\/[^?]+\?play=/, '/play/'))
  await expect(tab.getByRole('heading', { name: CLIP })).toBeVisible() // item loaded: Back knows its folder
  // The Back key (Escape / TV remote) hides a shown bar first, then exits.
  await expect(async () => {
    await tab.keyboard.press('Escape')
    await expect(tab).toHaveURL(/\/i\/[^/]+$/, { timeout: 1000 })
  }).toPass()
  await expect(tab.getByRole('button', { name: CLIP })).toBeVisible()
})

test('controls: ±10 s and Play / Pause, by button and by key @player', async ({
  paired,
}) => {
  const { page } = paired
  await play(page)
  const video = page.locator('video')
  const paused = () => video.evaluate((v: HTMLVideoElement) => v.paused)
  const at = () => video.evaluate((v: HTMLVideoElement) => v.currentTime)
  // Paused while seeking: the playhead moves by the skip alone.
  // Keys first: focus in the player, outside the bar (←/→ seek, Space
  // play-pause); inline, keys from the page body are mostly the page's.
  await page.locator('.player').focus()
  await page.keyboard.press('Space')
  await expect.poll(paused).toBe(true)
  let t = await at()
  await page.keyboard.press('ArrowRight')
  await expect.poll(at).toBeCloseTo(t + 10, 0)
  await page.keyboard.press('ArrowLeft')
  await expect.poll(at).toBeCloseTo(t, 0)
  await page.keyboard.press('Space')
  await expect.poll(paused).toBe(false)
  // Ctrl+K is the browser's (no toggle), so the plain K after it pauses;
  // a held K (keydown repeats) toggles once, so it plays again.
  await page.keyboard.press('Control+k')
  await page.keyboard.press('k')
  await expect.poll(paused).toBe(true)
  for (let i = 0; i < 3; i++) await page.keyboard.down('k') // 2nd on: repeat
  await page.keyboard.up('k')
  await expect.poll(paused).toBe(false)
  // The bar's buttons.
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true })
  await button('Pause').click()
  await expect.poll(paused).toBe(true)
  // Screen mode's pause icon (screen.spec) isn't the normal player's.
  await expect(page.getByRole('status', { name: 'Paused' })).toHaveCount(0)
  t = await at()
  await button('Forward 10 seconds').click()
  await expect.poll(at).toBeCloseTo(t + 10, 0)
  await button('Rewind 10 seconds').click()
  await expect.poll(at).toBeCloseTo(t, 0)
  await button('Play').click()
  await expect.poll(paused).toBe(false)
})

test('OS media controls (#1121): title + artwork, its buttons run the bar handlers, cleared on Back @player', async ({
  paired,
}) => {
  const { page } = paired
  // The OS buttons as the page sees them: whatever handler it set last
  // (paired's page is loaded already, and the player mounts later).
  await page.evaluate(() => {
    const w = window as unknown as { os: Record<string, unknown> }
    w.os = {}
    const ms = navigator.mediaSession
    const set = ms.setActionHandler.bind(ms)
    ms.setActionHandler = (k, f) => {
      w.os[k] = f
      set(k, f)
    }
  })
  await play(page)
  const os = (action: string, seekTime?: number) =>
    page.evaluate(
      ([k, t]) =>
        (window as unknown as { os: Record<string, (d: object) => void> }).os[
          k as string
        ]({ action: k, seekTime: t }),
      [action, seekTime] as const,
    )
  const meta = () =>
    page.evaluate(() => {
      const m = navigator.mediaSession.metadata
      return m && { title: m.title, art: m.artwork[0]?.src.slice(0, 5) }
    })
  await expect.poll(meta).toEqual({ title: CLIP, art: 'blob:' })
  expect(
    await page.evaluate(
      () => (window as unknown as { os: Record<string, unknown> }).os.nexttrack,
    ),
  ).toBeNull() // a movie: no next episode
  const video = page.locator('video')
  const paused = () => video.evaluate((v: HTMLVideoElement) => v.paused)
  const at = () => video.evaluate((v: HTMLVideoElement) => v.currentTime)
  const state = () => page.evaluate(() => navigator.mediaSession.playbackState)
  await expect.poll(state).toBe('playing')
  await os('pause')
  await expect.poll(paused).toBe(true)
  await expect.poll(state).toBe('paused')
  const t = await at()
  await os('seekforward')
  await expect.poll(at).toBeCloseTo(t + 10, 0)
  await os('seekbackward')
  await expect.poll(at).toBeCloseTo(t, 0)
  await os('seekto', 20)
  await expect.poll(at).toBeCloseTo(20, 0)
  await os('play')
  await expect.poll(paused).toBe(false)
  await os('play') // already playing: stays so
  await expect.poll(paused).toBe(false)
  await exitInline(page)
  await expect.poll(meta).toBeNull()
  expect(await state()).toBe('none')
  expect(
    await page.evaluate(() =>
      Object.values(
        (window as unknown as { os: Record<string, unknown> }).os,
      ).every((f) => f === null),
    ),
  ).toBe(true)
})

test('volume (#479): 50 % at first; slider, ↓ key and mute kept across a reload @player', async ({
  paired,
}) => {
  const { page } = paired
  await play(page)
  const video = page.locator('video')
  const vol = () =>
    video.evaluate((v: HTMLVideoElement) => [v.volume, v.muted] as const)
  // What comes back after a reload is what was stored: checked first, so a
  // lost save fails here, not as a wrong level later.
  const reload = async () => {
    const saved = () =>
      video.evaluate(
        (v: HTMLVideoElement) =>
          localStorage.getItem('streamiq.volume') === String(v.volume) &&
          localStorage.getItem('streamiq.muted') === (v.muted ? '1' : '0'),
      )
    await expect.poll(saved).toBe(true)
    await page.reload()
  }
  await expect.poll(vol).toEqual([0.5, false])
  await page.getByRole('slider', { name: 'Volume' }).fill('0.3')
  await page.getByRole('slider', { name: 'Volume' }).press('ArrowDown') // −10 %
  await expect.poll(async () => (await vol())[0]).toBeCloseTo(0.2, 2)
  await reload() // the deep link plays it again
  await expect.poll(async () => (await vol())[0]).toBeCloseTo(0.2, 2)
  await page.keyboard.press('m')
  await expect.poll(async () => (await vol())[1]).toBe(true)
  await reload()
  await expect.poll(async () => (await vol())[1]).toBe(true)
  expect((await vol())[0]).toBeCloseTo(0.2, 2) // mute keeps the level
  // 100 % is the element's own default (no volumechange on restore): the
  // slider still shows it.
  const slider = page.getByRole('slider', { name: 'Volume' })
  await slider.fill('1') // unmutes too
  await expect.poll(vol).toEqual([1, false])
  await reload()
  await expect.poll(vol).toEqual([1, false])
  await expect(slider).toHaveValue('1')
  // Dragged to 0 = muted; it comes back muted at 50 %, so unmuting is audible.
  await slider.fill('0')
  await expect.poll(vol).toEqual([0, true])
  await reload()
  await expect.poll(vol).toEqual([0.5, true])
})

test('quality (#108, #161): Auto and Source only; Source reloads at the playhead, remembered @player', async ({
  paired,
}) => {
  const { page, user } = paired
  await pinLink(page, user, 100) // Auto's pick must not depend on load
  await arrange(page, DIAG)
  await play(page, CLIP, 3) // the switch below logs @3 or later
  await openDock(page)
  // Rungs that would not scale the 360p clip down are hidden (480p too).
  // Auto: the pinned 100 Mbps link fits the clip.
  await menu(page)
  await page
    .getByRole('menuitem', {
      name: /^Quality.*Auto \(your connection ~100 Mbps\) · Original 360p/,
    })
    .click()
  await expect(page.getByRole('menuitemradio')).toHaveText([
    /Auto/, // ✓ Auto
    /^Source360p, [\d.,]+ Mbps$/, // the clip's size + bitrate
  ])
  await page.getByRole('menuitemradio', { name: /^Source/ }).click()
  await expect(
    page.getByText(
      /jellyfin: video remux \(h264\)[\s\S]*quality: Source \(no limit\)[\s\S]*quality: switch to Source @([3-9]|[1-9]\d)\./, // reloaded at the playhead
    ),
  ).toBeVisible()
  await expect.poll(() => videoTime(page)).toBeGreaterThan(2.5) // and plays on there
  await page.reload()
  await menu(page)
  await expect(
    page.getByRole('menuitem', { name: /^Quality.*Source · Original 360p/ }),
  ).toBeVisible() // remembered
  // The subtitle codec too: debug mode is on.
  await page.getByRole('menuitem', { name: /^Subtitles/ }).click()
  await expect(page.getByRole('menuitemradio', { name: /SRT$/ })).toBeVisible()
})

test('a dropped tunnel (#598): a new one, playback goes on at the playhead with the same audio @player', async ({
  paired,
}) => {
  const { page } = paired
  await keepPcs(page)
  await arrange(page, DIAG)
  await play(page, CLIP, 3)
  await openDock(page)
  const de = await language(page, 'deu')
  await menu(page)
  await page.getByRole('menuitem', { name: /^Audio/ }).click()
  await page
    .getByRole('menuitemradio', { name: new RegExp(`^${de}.*AAC mono`) })
    .click()
  // The dock's log is newest first: German playing.
  const switched =
    /audio copy \(aac 1ch, stream (\d+)\)[\s\S]*audio: switch to stream \1 @/
  const log = page.locator('pre.dock-log')
  await expect(log).toContainText(switched)
  const stream = must(switched.exec(await log.innerText()), 'switch')[1]
  // What a network change leaves: a dead tunnel (closed, like failed).
  const at = await videoTime(page)
  await page.evaluate(() =>
    (window as { pcs?: RTCPeerConnection[] }).pcs
      ?.findLast((x) => x.connectionState === 'connected')
      ?.close(),
  )
  // The switch line itself can be past the dock's 50 lines by now: two loads.
  await expect(log).toContainText(
    new RegExp(
      String.raw`audio copy \(aac 1ch, stream ${stream}\)[\s\S]*reconnected @([3-9]|[1-9]\d)\.[\s\S]*tunnel dropped: reconnecting`,
    ),
    { timeout: 30_000 },
  )
  await expect.poll(() => videoTime(page)).toBeGreaterThan(at + 1) // and plays on
  await expect(page.locator('main').getByRole('alert')).toHaveCount(0)
  await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0) // no spinner left
})

test('no channel left on a connected tunnel (#1073): one event line, playback goes on over a new tunnel with the same quality, audio and subtitles @player', async ({
  paired,
}) => {
  const { page } = paired
  await keepPcs(page)
  await arrange(page, DIAG)
  await play(page)
  await openDock(page)
  const pick = async (row: RegExp, option: RegExp) => {
    await menu(page)
    await page.getByRole('menuitem', { name: row }).click()
    await page.getByRole('menuitemradio', { name: option }).click()
  }
  await pick(/^Quality/, /^Source/)
  await pick(/^Audio/, new RegExp(`^${await language(page, 'deu')}.*AAC mono`))
  await pick(/^Subtitles/, /SRT$/)
  const log = page.locator('pre.dock-log') // newest first
  const switched = /audio copy \(aac 1ch, stream (\d+)\)[\s\S]*audio: switch/
  await expect(log).toContainText(switched)
  const stream = must(switched.exec(await log.innerText()), 'switch')[1]
  await expect.poll(() => videoTime(page)).toBeGreaterThan(3)
  const at = await videoTime(page)
  // What Chrome does once its channel ids are used up: this tunnel only.
  await page.evaluate(() => {
    const w = window as { pcs?: RTCPeerConnection[]; sameLoad?: boolean }
    w.sameLoad = true
    const pc = w.pcs?.findLast((x) => x.connectionState === 'connected')
    if (!pc) throw new Error('no connected tunnel')
    pc.createDataChannel = () => {
      if (pc.connectionState === 'closed')
        throw new DOMException('closed', 'InvalidStateError')
      throw new DOMException('RTCDataChannel creation failed', 'OperationError')
    }
  })
  await expect(log).toContainText(
    new RegExp(
      String.raw`audio copy \(aac 1ch, stream ${stream}\)[\s\S]*quality: Source[\s\S]*reconnected @([3-9]|[1-9]\d)\.[\s\S]*tunnel dropped: reconnecting`,
    ),
    { timeout: 30_000 },
  )
  const lost = (await log.innerText()).match(/tunnel lost: .*/g) ?? []
  expect(lost).toHaveLength(1)
  expect(lost[0]).toMatch(
    /creation failed\) · [1-9]\d* channels opened, \d+ closed but not confirmed$/,
  )
  await expect.poll(() => videoTime(page)).toBeGreaterThan(at + 1) // and plays on
  await expect
    .poll(() =>
      page
        .locator('video')
        .evaluate((v: HTMLVideoElement) =>
          [...v.textTracks].some(
            (t) => t.mode === 'showing' && !!t.activeCues?.length,
          ),
        ),
    )
    .toBe(true)
  await expect(page.locator('main').getByRole('alert')).toHaveCount(0)
  expect(
    await page.evaluate(() => (window as { sameLoad?: boolean }).sameLoad),
  ).toBe(true) // no page reload
})

test('no channel left while a title starts (#1073): it starts again over the new tunnel, at its saved position with its subtitles @player', async ({
  paired,
}) => {
  const { page } = paired
  await keepPcs(page)
  await arrange(page, DIAG)
  await openLibrary(page)
  await page.getByRole('button', { name: /Movies/ }).click()
  await page.getByRole('button', { name: CLIP }).click()
  await expect(page).toHaveURL(/\/i\/[^/?]+$/)
  const id = must(page.url().match(/\/i\/([^/?]+)$/), 'item id')[1]
  const saved = await viaTunnel(page, `/UserItems/${id}/UserData`, {
    PlaybackPositionTicks: 12 * 10_000_000,
  })
  expect(saved.status).toBe(200)
  // The first tunnel opens no channel from the player's first request on.
  await page.addInitScript(() => {
    const dead = new Set<RTCPeerConnection>()
    const create = RTCPeerConnection.prototype.createDataChannel
    RTCPeerConnection.prototype.createDataChannel = function (label, o) {
      if (label === 'req:/streamiq/clients/profile' && !dead.size)
        dead.add(this)
      if (dead.has(this) && this.connectionState !== 'closed')
        throw new DOMException(
          'RTCDataChannel creation failed',
          'OperationError',
        )
      return create.call(this, label, o)
    }
  })
  await page.goto(`${page.url()}?play=${id}`)
  await expect
    .poll(() => videoTime(page), { timeout: 30_000 })
    .toBeGreaterThan(11.5)
  await openDock(page)
  await expect(page.locator('pre.dock-log')).toContainText(
    /reconnected while starting[\s\S]*tunnel lost: /,
  )
  await menu(page)
  await expect(page.getByRole('menuitem', { name: /^Subtitles/ })).toBeVisible()
  await expect(page.locator('main').getByRole('alert')).toHaveCount(0)
})

test('clock while a resume loads (#1165): the saved position from its first text on, never 0:00 @player', async ({
  paired,
}) => {
  const { page } = paired
  await keepPcs(page)
  await page.reload()
  await openLibrary(page)
  await page.getByRole('button', { name: /Movies/ }).click()
  await page.getByRole('button', { name: CLIP }).click()
  await expect(page).toHaveURL(/\/i\/[^/?]+$/)
  const id = must(page.url().match(/\/i\/([^/?]+)$/), 'item id')[1]
  const saved = await viaTunnel(page, `/UserItems/${id}/UserData`, {
    PlaybackPositionTicks: 12.7 * 10_000_000,
  })
  expect(saved.status).toBe(200)
  // Every clock text with the seek bar's value and whether a frame was there.
  await page.addInitScript(() => {
    const w = window as unknown as { clocks: string[] }
    w.clocks = []
    new MutationObserver(() => {
      const time = document.querySelector('.player .time')?.textContent
      const seek = document.querySelector<HTMLInputElement>('[data-seek]')
      const v = document.querySelector('video')
      if (!time || !seek || !v) return
      const now = `${time} · ${seek.value} · ${v.readyState >= 2 ? 'frame' : 'loading'}`
      if (w.clocks.at(-1) !== now) w.clocks.push(now)
    }).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    })
  })
  await page.goto(`${page.url()}?play=${id}`)
  await expect
    .poll(() => videoTime(page), { timeout: 30_000 })
    .toBeGreaterThan(12.5)
  const clocks = await page.evaluate(
    () => (window as unknown as { clocks: string[] }).clocks,
  )
  expect(clocks[0]).toMatch(/^0:12 \/ 0:30 · 12 · loading$/)
  expect(clocks.filter((c) => c.startsWith('0:00'))).toEqual([])
})

test('±10 s while a resume loads (#1200): from the saved position, before and after hls.js attached; clock and playback land there @player', async ({
  paired,
}) => {
  const { page } = paired
  await keepPcs(page)
  await page.reload()
  await openLibrary(page)
  await page.getByRole('button', { name: /Movies/ }).click()
  await page.getByRole('button', { name: CLIP }).click()
  await expect(page).toHaveURL(/\/i\/[^/?]+$/)
  const id = must(page.url().match(/\/i\/([^/?]+)$/), 'item id')[1]
  const saved = await viaTunnel(page, `/UserItems/${id}/UserData`, {
    PlaybackPositionTicks: 12.7 * 10_000_000,
  })
  expect(saved.status).toBe(200)
  const SEGMENTS = /\/hls1\//
  const { held, release } = await holdRequests(page, /\/PlaybackInfo/)
  const clock = page.locator('.player .time')
  await page.goto(`${page.url()}?play=${id}`)
  await expect(clock).toHaveText('0:12 / 0:30')
  await page.keyboard.press('ArrowRight')
  await expect(clock).toHaveText('0:22 / 0:30')
  await release(SEGMENTS)
  await held() // hls.js is attached and waits for its first segment
  await page.keyboard.press('ArrowLeft')
  await expect(clock).toHaveText('0:12 / 0:30')
  await page.getByRole('button', { name: 'Rewind 10 seconds' }).click()
  await expect(clock).toHaveText('0:02 / 0:30')
  expect(await videoTime(page)).toBe(-1) // still loading
  await release()
  await expect
    .poll(() => videoTime(page), { timeout: 30_000 })
    .toBeGreaterThan(2.5)
  expect(await videoTime(page)).toBeLessThan(8)
  await expect(clock).toHaveText(/^0:0[2-9] /)
})

test('compatible mode (#113, #792, #809): an H.264 + AAC file still remuxes; the gateway keeps the profile, the transcode report uses it @player', async ({
  paired,
}) => {
  const { page } = paired
  await arrange(page, { ...DIAG, 'streamiq.settings.compatible': '1' })
  await play(page)
  await openDock(page)
  await expect(
    page.getByText(
      // newest first: this playback's decision, after its mode line
      /jellyfin: video remux \(h264\) · audio copy[\s\S]*compatible mode: on/,
    ),
  ).toBeVisible()
  // The playback stored its probe on the gateway: this browser's paired client.
  await page.goto(appUrl('/gateways'))
  await openGateway(page)
  await page.locator('summary', { hasText: 'Paired clients' }).click()
  const self = page.locator('.clients li').filter({ hasText: '(this browser)' })
  await expect(self).toContainText(
    /h264 .* · audio .* · Compatible mode · probed /,
  )
  // The transcode report checks the library against that profile: compatible
  // mode is H.264 + stereo AAC, so the HEVC + AC3 fixture transcodes both.
  const name = (await self.locator('span').first().textContent())?.split(
    ' (this browser)',
  )[0]
  await page.getByRole('link', { name: 'Transcode report' }).click()
  const row = page
    .locator('.transcodes li')
    .filter({ hasText: 'streamiq e2e hevc ac3' })
  await expect(row).toContainText(`video: HEVC · ${name}`)
  await expect(row.locator('small', { hasText: 'audio: AC3 ' })).toContainText(
    `· ${name}`,
  )
})

test('a final playback error (#552): the load stops once, the stuck check stays quiet @player', async ({
  paired,
}) => {
  const { page } = paired
  await arrange(page, DIAG)
  await play(page)
  // ?fail=9: every load looks stuck (diag.ts), so remux → video transcode →
  // compatible → the error. Every later video append would be stuck again.
  const url = new URL(page.url())
  url.searchParams.set('fail', '9')
  await page.goto(url.href)
  await page.setViewportSize({ width: 400, height: 800 }) // a phone's small hero
  await expect(
    page.getByText('Playback failed (even in compatible mode)'),
  ).toBeVisible({ timeout: 60_000 })
  // Inline, the error grows the hero's box instead of being cut off by it.
  const hero = must(await page.locator('.hero-player').boundingBox(), 'hero')
  const error = must(
    await page.locator('.hero-player .state').boundingBox(),
    'error',
  )
  expect(error.y + error.height).toBeLessThanOrEqual(hero.y + hero.height + 1)
  await openDock(page)
  const log = page.locator('pre.dock-log')
  await expect(log).toContainText('load stopped: playback error')
  // oxlint-disable-next-line playwright/no-wait-for-timeout -- proves nothing more happens: no state to wait on
  await page.waitForTimeout(3_000) // unstopped, hls loads the whole clip by now
  const text = (await log.textContent()) ?? ''
  expect(text.split('load stopped: playback error').length - 1).toBe(1)
  // The 30 s clip in ~3 s segments: stopped after the 4th stuck append, not
  // buffered to its end.
  const end = await page
    .locator('video')
    .evaluate((v: HTMLVideoElement) => v.buffered.end(v.buffered.length - 1))
  expect(end).toBeLessThan(25)
})

test('Auto on a slow link (#162): capped at 480p, Source warns @player', async ({
  paired,
}) => {
  const { page, user } = paired
  // A slow home upload, simulated: 0.1 Mbps (the clip is ~0.2).
  await pinLink(page, user, 0.1)
  await arrange(page, DIAG)
  await play(page)
  await openDock(page)
  await expect(
    page.getByText(
      // newest first: Jellyfin's decision, the limit, Auto's pick
      /jellyfin: video transcode[\s\S]*quality: Auto \(≤480p, 0\.07 Mbps\)[\s\S]*auto: link ~0\.1 Mbps \(stored hint\) → cap 0\.1 Mbps, source [\d.]+ Mbps → 480p/,
    ),
  ).toBeVisible()
  await menu(page)
  await page
    .getByRole('menuitem', {
      name: /^Quality.*Auto · 480p \(your connection ~0\.1 Mbps\) · Transcoded to 360p/,
    })
    .click()
  await expect(
    page.getByRole('menuitemradio', { name: /^Source/ }),
  ).toContainText('faster than your connection, may stutter')
})

test('data saver (#291): a small measurement, Auto at 480p @player', async ({
  paired,
}) => {
  const { page } = paired
  await arrange(page, { ...DIAG, 'streamiq.settings.dataSaver': 'on' })
  await play(page)
  await openDock(page)
  await expect(
    page.getByText(
      /speed: ~[\d.]+ Mbps \(median of [\d. /]+, data saver: 3 × 1 MiB, not kept/,
    ),
  ).toBeVisible()
  await expect(
    page.getByText(
      /quality: Auto \(≤480p[\s\S]*auto: link .*data saver on → 480p/,
    ),
  ).toBeVisible()
  await menu(page)
  await expect(
    page.getByRole('menuitem', { name: /^Quality.*Auto · 480p \(data saver/ }),
  ).toBeVisible()
})

test('Auto measures once per tunnel, then uses the cache @player', async ({
  paired,
}) => {
  const { page } = paired
  await countBursts(page)
  await arrange(page, DIAG)
  await play(page)
  await openDock(page)
  await expect(page.getByText(/speed: ~[\d.]+ Mbps \(median of/)).toBeVisible()
  expect(await bursts(page)).toBe(4) // warm-up + 3
  await exitInline(page)
  await page.getByRole('button', { name: /^(Play|Resume)$/ }).click()
  await expect(
    page.getByText(/speed: ~[\d.]+ Mbps \(cached, \d+ min old; direct/),
  ).toBeVisible()
  expect(await bursts(page)).toBe(4)
})

test('Measure connection speed Off: Auto plays with no burst @player', async ({
  paired,
}) => {
  const { page } = paired
  await countBursts(page)
  await arrange(page, { ...DIAG, 'streamiq.settings.speedEvery': 'off' })
  await play(page)
  await openDock(page)
  await expect(
    page.getByText('speed: not measured (Measure connection speed: Off)'),
  ).toBeVisible()
  expect(await bursts(page)).toBe(0)
})

test('audio (#109): English first; German reloads at the playhead @player', async ({
  paired,
}) => {
  const { page } = paired
  await arrange(page, DIAG)
  await play(page)
  await openDock(page)
  const [en, de] = [await language(page, 'eng'), await language(page, 'deu')]
  // Jellyfin's default track (English, 440 Hz) first.
  await page
    .locator('video')
    .evaluate((v: HTMLVideoElement) => (v.currentTime = 1)) // room left in the 30 s clip
  await expect.poll(() => pitch(page), { timeout: 30_000 }).toBeCloseTo(440, -2)
  // A switch reloads at the playhead with AudioStreamIndex; the remux
  // carries the German track (880 Hz).
  await menu(page)
  await page
    .getByRole('menuitem', { name: new RegExp(`^Audio.*${en}`) })
    .click()
  await page
    .getByRole('menuitemradio', { name: new RegExp(`^${de}.*AAC mono`) })
    .click()
  // The reload shows the last frame meanwhile, not a black, resized box.
  expect(
    await page.locator('video').evaluate((v: HTMLVideoElement) => v.poster),
  ).toMatch(/^data:image\/jpeg/)
  await expect.poll(() => pitch(page), { timeout: 30_000 }).toBeCloseTo(880, -2)
  await expect(
    page.getByText(
      /jellyfin: video remux \(h264\) · audio copy \(aac 1ch, stream (\d+)\)[\s\S]*audio: switch to stream \1 @\d/,
    ),
  ).toBeVisible()
})

test('auto audio (#252): a decodable track instead of an MP2 default @player', async ({
  paired,
}) => {
  const { page } = paired
  await arrange(page, DIAG)
  await play(page, 'streamiq e2e mp2 default', 0)
  await openDock(page)
  await expect.poll(() => pitch(page), { timeout: 30_000 }).toBeCloseTo(880, -2)
  // Newest first: this load's decision, then the pick before it. Video may
  // transcode (the mkv has no bitrate); the audio is copied.
  await expect(
    page.getByText(
      /jellyfin: video \w+ \(h264\) · audio copy \(aac 1ch, stream (\d+)\)[\s\S]*audio: default not decodable, stream \1 instead/,
    ),
  ).toBeVisible()
  // The audio menu shows it as the one playing.
  await menu(page)
  await page.getByRole('menuitem', { name: /^Audio/ }).click()
  await expect(
    page.getByRole('menuitemradio', { name: /AAC mono/, checked: true }),
  ).toBeVisible()
})

test('subtitles (#136, #269): off at first; the SRT cue at its own time; Off clears it @player', async ({
  paired,
}) => {
  const { page } = paired
  await play(page, CLIP, 3)
  const [en, de] = [await language(page, 'eng'), await language(page, 'deu')]
  // Mid-clip first (cues landed seconds off after a start past 0): an
  // audio switch restarts the stream at the playhead.
  await menu(page)
  // Outside debug mode the menu names no codec and no bitrate.
  await expect(
    page.getByRole('menuitem', { name: /^Quality.*360p \(original\)/ }),
  ).toBeVisible()
  await page
    .getByRole('menuitem', { name: new RegExp(`^Audio.*${en}`) })
    .click()
  await page
    .getByRole('menuitemradio', { name: new RegExp(`^${de} ?mono$`) })
    .click()
  await expect.poll(() => pitch(page), { timeout: 30_000 }).toBeCloseTo(880, -2)
  const cue = () =>
    page.locator('video').evaluate((v: HTMLVideoElement) =>
      [...v.textTracks]
        .filter((t) => t.mode === 'showing')
        .flatMap((t) => [...(t.activeCues ?? [])])
        .map((c) => (c as VTTCue).text)
        .join(),
    )
  expect(await cue()).toBe('')
  await menu(page)
  await page.getByRole('menuitem', { name: /^Subtitles.*Off/ }).click()
  await page.getByRole('menuitemradio', { name: new RegExp(`^${en}$`) }).click()
  await expect.poll(cue, { timeout: 15_000 }).toBe('streamiq e2e subtitle')
  // At its own time (0–30 s), not shifted by the mid-clip start.
  expect(
    await page.locator('video').evaluate((v: HTMLVideoElement) =>
      [...v.textTracks]
        .filter((t) => t.mode === 'showing')
        .flatMap((t) => [...(t.cues ?? [])])
        .map((c) => [c.startTime, c.endTime]),
    ),
  ).toEqual([[0, 30]])
  await menu(page)
  await page
    .getByRole('menuitem', { name: new RegExp(`^Subtitles.*${en}`) })
    .click()
  await page.getByRole('menuitemradio', { name: /^Off/ }).click()
  await expect.poll(cue).toBe('')
})

const upNext = (p: Page) => p.getByRole('dialog', { name: 'Up next' })

test('next episode (#205, #344, #378, #1097): the following one, across seasons, by the button or the countdown; none after the last @player', async ({
  paired,
}) => {
  const { page: a } = paired
  await openLibrary(a)
  await a.getByRole('button', { name: /Shows/ }).click()
  await a.getByRole('button', { name: /StreamIQ Test Series/ }).click()
  const now = (ep: string) => a.locator('.now p', { hasText: ep })
  const playing = (secs = 0) =>
    expect.poll(() => videoTime(a), { timeout: 30_000 }).toBeGreaterThan(secs)
  // The focused hero card names the episode to play; OK plays it.
  const primary = a.locator('button.hero')
  await expect(primary).toBeFocused()
  expect(await primary.textContent()).toContain('S1 · E1')
  await a.keyboard.press('Enter')
  await expect(now('S1 · E1')).toBeVisible()
  await playing()
  await toEnd(a)
  // Finished episode: the countdown card names the next one, Play now
  // focused for a remote's OK; Back cancels it.
  const card = upNext(a)
  await expect(card).toContainText('S1 · E2')
  await expect(card).toContainText(/Next episode in \d+ s/)
  await expect(card.getByRole('button', { name: 'Play now' })).toBeFocused()
  await a.keyboard.press('Escape')
  await expect(card).toBeHidden()
  // Cancelled: inline playback stops; the first hero card shown already
  // names the next one (no stale "S1 · E1").
  await expect(primary).toBeFocused()
  expect(await primary.textContent()).toContain('S1 · E2')
  await a.keyboard.press('Enter')
  await expect(now('S1 · E2')).toBeVisible()
  // Season 1's last episode leads to season 2's first.
  await a.getByRole('button', { name: 'Next episode' }).click()
  await expect(now('S2 · E1')).toBeVisible()
  await playing(1)
  // The countdown at 0 plays the next one in place.
  await toEnd(a)
  await expect(upNext(a)).toBeVisible()
  await expect(now('S2 · E2')).toBeVisible({ timeout: 20_000 })
  await playing(1)
  const series = a.locator('.player').getByRole('heading', {
    name: 'StreamIQ Test Series',
  })
  await expect(series).toBeHidden()
  await a.getByRole('button', { name: 'Fullscreen' }).click()
  await expect(series).toBeVisible() // over its S · E line
  await expect(now('S2 · E2')).toBeVisible()
  await a.getByRole('button', { name: 'Exit fullscreen' }).click()
  // The series' last episode: no button, and at its end no card: inline
  // playback stops as before.
  await expect(a.getByRole('button', { name: 'Next episode' })).toHaveCount(0)
  await toEnd(a)
  await expect(primary).toBeVisible()
  await expect(upNext(a)).toHaveCount(0)
  // Next episode swapped in place: one Back leaves.
  await a.goBack()
  await expect(
    a.getByRole('button', { name: /StreamIQ Test Series/ }),
  ).toBeVisible()
})

test('next episode countdown on the player page (#1097): Play now replaces the entry, Cancel stays on the last frame; none after a movie or with Autoplay off @player', async ({
  paired,
}) => {
  const { page: a } = paired
  await openLibrary(a)
  await a.getByRole('button', { name: /Shows/ }).click()
  await a.getByRole('button', { name: /StreamIQ Test Series/ }).click()
  await a.locator('button.hero').click()
  await expect(a).toHaveURL(/\?play=/)
  await a.goto(a.url().replace(/\/i\/[^?]+\?play=/, '/play/'))
  const now = (ep: string) => a.locator('.now p', { hasText: ep })
  const ended = () =>
    a.locator('video').evaluate((v: HTMLVideoElement) => v.ended)
  await expect(now('S1 · E1')).toBeVisible()
  await expect.poll(() => videoTime(a), { timeout: 30_000 }).toBeGreaterThan(0)
  await toEnd(a)
  await upNext(a).getByRole('button', { name: 'Play now' }).click()
  await expect(now('S1 · E2')).toBeVisible()
  // Cancel: the player stays on the episode's last frame.
  await expect.poll(() => videoTime(a), { timeout: 30_000 }).toBeGreaterThan(0)
  await toEnd(a)
  await upNext(a).getByRole('button', { name: 'Cancel' }).click()
  await expect(upNext(a)).toHaveCount(0)
  await expect(now('S1 · E2')).toBeVisible()
  expect(await ended()).toBe(true)
  // Play now replaced the entry: Back leaves the player page (to the
  // episode's inline player).
  await a.goBack()
  await expect(a).toHaveURL(/\?play=/)
  const inline = a.url()
  const stopped = async () => {
    await expect(a.locator('button.hero')).toBeVisible()
    await expect(upNext(a)).toHaveCount(0)
  }
  // A movie: no card, inline playback stops as before.
  await play(a)
  await toEnd(a)
  await stopped()
  // Autoplay off (Settings → Playback, stored per device): an episode ends
  // as before too.
  await arrange(a, { 'streamiq.settings.autoplayOff': '1' })
  await a.goto(inline)
  await expect.poll(() => videoTime(a), { timeout: 30_000 }).toBeGreaterThan(0)
  await toEnd(a)
  await stopped()
})

test('Report a problem (#1033): from the menu by remote, the last minutes to the gateway, playback goes on @player', async ({
  paired,
}) => {
  const { page, gateway } = paired
  await play(page, CLIP, 5) // a few samples, every 2 s
  await menu(page)
  const quality = page.getByRole('menuitem', { name: /^Quality/ })
  const subtitles = page.getByRole('menuitem', { name: /^Subtitles/ })
  await expect(quality).toBeFocused()
  // Back from Subtitles' page lands on Subtitles; the gear (Enter, by remote)
  // opens on the first row again, not one ↓ above the entry.
  for (const key of ['ArrowDown', 'ArrowDown', 'Enter', 'Escape'])
    await page.keyboard.press(key)
  await expect(subtitles).toBeFocused()
  await page.keyboard.press('Escape') // closes, the gear focused
  await expect(subtitles).toBeHidden()
  await page.keyboard.press('Enter')
  await expect(quality).toBeFocused()
  // Read past HIDE_MS without a key: the menu and the bar stay up.
  const t0 = await videoTime(page)
  await expect.poll(() => videoTime(page)).toBeGreaterThan(t0 + 5)
  await expect(quality).toBeFocused()
  const bar = page.locator('.bar')
  await expect(bar).toHaveAttribute('data-shown', 'true')
  // Closed by Back (no poke), the bar still hides.
  await page.keyboard.press('Escape')
  await expect(bar).toHaveAttribute('data-shown', 'false', { timeout: 10_000 })
  await page.keyboard.press('ArrowDown') // the bar up again
  await menu(page)
  const entry = page.getByRole('menuitem', { name: /^Report a problem/ })
  // The remote's ↓ from Quality: Audio, Subtitles (the clip has both), then the entry.
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown')
  await expect(entry).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(entry).toContainText('Sent')
  const t = await videoTime(page)
  await expect.poll(() => videoTime(page)).toBeGreaterThan(t + 0.5) // still plays
  const [r] = problemReports(gateway.stateDir)
  expect(r.kind).toBe('playback')
  expect(r.text).toMatch(
    /^StreamIQ problem report\ntime: \S+\ntotals: page up .*, \d+ requests, \d+ failed/,
  )
  expect(r.text).toMatch(
    /\nopened: \/.*\nlast used gateway at page load: \S+\ngateway at page load: \S+ ".*" online · .*\npicked: \S+ \((URL|last used|first online)\)\nlast used gateway now: \S+\nstorage: .*\nstored values: .*\n/,
  )
  expect(r.text).toMatch(
    /\nplayback: item \w+ · video h264 640x360 · quality Auto · remux /,
  )
  expect(r.text).toMatch(
    /\nsamples, every 2 s \(\d+\):\n[\s\S]* t=\d+\.\d shown=\d+ dropped=\d+ lag=\d+ms buffered=[\d.]+-[\d.]+ \([\d.]+s ahead\) ready=\d inflight=\d+ received=\d+kB\n/,
  )
  expect(r.text).toMatch(/\nsamples, [\s\S]* received=[1-9]\d*kB\n/)
  expect(r.text).toMatch(/\nevents \(\d+\):\n[\s\S]*video playing/)
  expect(r.text).toMatch(/\n[^\n]*hls buffered main sn \d+ \d+\.\d-\d+\.\d\n/)
  expect(r.text).toMatch(
    /\ntunnel requests \(\d+\):\n.* \/\S+ \d+ ms HTTP 200 \d+ B\n/,
  )
  expect(r.text).not.toMatch(/\?\S*(api_key|ApiKey|token)=/i)
})

test('a report after a reload (#1072): led by the run before it, once @player', async ({
  paired,
}) => {
  const { page, gateway } = paired
  await play(page, CLIP, 3) // saved at the first sample, then every 10 s
  await page.reload()
  await menu(page)
  const entry = page.getByRole('menuitem', { name: /^Report a problem/ })
  await entry.click()
  await expect(entry).toContainText('Sent')
  const [r] = problemReports(gateway.stateDir)
  expect(r.text).toMatch(
    /\npairing: .*\nplayback: .*\n\nprevious run \(3\):\nended: the page was closed or reloaded\nsaved: .*\nplayback: item \w+ · video h264 /,
  )
  expect(r.text).toMatch(
    /\nprevious run: events \(\d+\):\n[\s\S]*video playing/,
  )
  expect(r.text).toMatch(
    /\nprevious run: tunnel requests \(\d+\):\n.* \d+ ms HTTP 200/,
  )
  // Sent once: the next report leaves it out.
  await entry.click()
  await expect.poll(() => problemReports(gateway.stateDir).length).toBe(2)
  // Its section only: the header may count this run's own save among the stored entries.
  expect(problemReports(gateway.stateDir)[1].text).not.toMatch(/\nprevious run/)
})

test('a fatal error (#1072): Send report fails, the report is kept, the next report carries it @player', async ({
  paired,
}) => {
  const { page, gateway } = paired
  // A report's request fails while the flag is set: a tunnel that stopped working.
  await page.addInitScript(() => {
    const create = RTCPeerConnection.prototype.createDataChannel
    RTCPeerConnection.prototype.createDataChannel = function (l, o) {
      if (l.includes('/streamiq/reports') && localStorage.getItem('e2e.drop'))
        throw new Error('dropped by the test')
      return create.call(this, l, o)
    }
  })
  await page.reload()
  await play(page)
  await page.evaluate(() => localStorage.setItem('e2e.drop', '1'))
  // ?fail=9: every load looks stuck, so the chain ends in a playback error.
  const url = new URL(page.url())
  url.searchParams.set('fail', '9')
  await page.goto(url.href)
  const error = page.getByRole('alert')
  await expect(error).toContainText('Playback failed', { timeout: 60_000 })
  await error.getByRole('button', { name: 'Send report' }).click()
  await expect(error).toContainText("Couldn't send: kept for the next report")
  expect(problemReports(gateway.stateDir)).toHaveLength(0)
  await page.evaluate(() => localStorage.removeItem('e2e.drop'))
  url.searchParams.delete('fail')
  await page.goto(url.href)
  await menu(page)
  const entry = page.getByRole('menuitem', { name: /^Report a problem/ })
  await entry.click()
  await expect(entry).toContainText('Sent')
  const [r] = problemReports(gateway.stateDir)
  expect(r.text).toMatch(
    /\nprevious run \(3\):\nended: the page was closed or reloaded, after Playback failed .*; a report of it couldn't be sent\n/,
  )
  expect(r.text).toMatch(
    /\nprevious run: events \(\d+\):\n[\s\S]*load stopped: playback error/,
  )
})

test('back buffer (#1045): played media over 30 s behind the playhead leaves the buffer; −10 s twice plays from it @player', async ({
  paired,
}) => {
  const { page } = paired
  await page.addInitScript(() => {
    const w = window as unknown as { segments: string[] }
    w.segments = []
    const create = RTCPeerConnection.prototype.createDataChannel
    RTCPeerConnection.prototype.createDataChannel = function (l, o) {
      const n = /\/hls1\/\w+\/(\d+)\./.exec(l)?.[1] // media segments, not the init one (-1)
      if (n) w.segments.push(n)
      return create.call(this, l, o)
    }
  })
  await page.reload()
  await play(page, LONG)
  const video = page.locator('video')
  const buffered = () =>
    video.evaluate((v: HTMLVideoElement) => ({
      behind: v.currentTime - v.buffered.start(0),
      end: v.buffered.end(v.buffered.length - 1),
    }))
  const segments = () =>
    page.evaluate(() => (window as unknown as { segments: string[] }).segments)
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true })
  // The forward buffer, then a seek inside it: 50 s played or skipped over.
  await expect.poll(async () => (await buffered()).end).toBeGreaterThan(55)
  await button('Pause').click()
  await video.evaluate((v: HTMLVideoElement) => (v.currentTime = 50))
  await expect
    .poll(async () => (await buffered()).behind)
    .toBeLessThanOrEqual(30 + SEGMENT)
  await button('Rewind 10 seconds').click()
  await button('Rewind 10 seconds').click()
  await expect.poll(() => videoTime(page)).toBeCloseTo(30, 0)
  await button('Play').click()
  await expect.poll(() => videoTime(page)).toBeGreaterThan(31)
  // The segments of 30–50 s came once. ponytail: at the forward end hls.js
  // fetches its last one or two again, with or without the cap.
  const rewound = (await segments()).filter((n) => +n * SEGMENT < 50)
  expect(rewound).toEqual([...new Set(rewound)])
  expect(rewound.length).toBeGreaterThan(30 / SEGMENT)
})

test('seek back outside the buffer (#1071): what was ahead goes and comes again in order, no join; the report names the drop @player', async ({
  paired,
}) => {
  const { page, gateway } = paired
  await page.addInitScript(() => {
    const w = window as unknown as { segments: number[] }
    w.segments = []
    const create = RTCPeerConnection.prototype.createDataChannel
    RTCPeerConnection.prototype.createDataChannel = function (l, o) {
      const n = /\/hls1\/\w+\/(\d+)\./.exec(l)?.[1]
      if (n) w.segments.push(+n)
      return create.call(this, l, o)
    }
  })
  await page.reload()
  await play(page, LONG)
  const video = page.locator('video')
  const ranges = () =>
    video.evaluate((v: HTMLVideoElement) =>
      Array.from({ length: v.buffered.length }, (_, i) => ({
        start: v.buffered.start(i),
        end: v.buffered.end(i),
      })),
    )
  const seek = (t: number) =>
    video.evaluate((v: HTMLVideoElement, to) => (v.currentTime = to), t)
  const segments = () =>
    page.evaluate(() => (window as unknown as { segments: number[] }).segments)
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true })
  // Buffered to the clip's end, the start trimmed: 10 s is outside.
  await button('Pause').click()
  await seek(80)
  await expect
    .poll(async () => (await ranges()).at(-1)?.end ?? 0, { timeout: 30_000 })
    .toBeGreaterThan(115)
  await expect.poll(async () => (await ranges())[0].start).toBeGreaterThan(20)
  const kept = must((await ranges())[0], 'a buffered range').start
  const before = (await segments()).length
  await seek(10)
  await expect
    .poll(async () => (await ranges())[0]?.end ?? 0, { timeout: 30_000 })
    .toBeGreaterThan(kept + SEGMENT)
  expect(await ranges()).toHaveLength(1)
  // In order from the seek, the kept ones too: none was left to join.
  const again = (await segments()).slice(before)
  expect(again).toEqual(again.map((_, i) => again[0] + i))
  expect(again[0] * SEGMENT).toBeLessThanOrEqual(10)
  expect(again.length * SEGMENT).toBeGreaterThan(kept)
  // Past the place where the old buffer started.
  await seek(kept - 1)
  await button('Play').click()
  await expect.poll(() => videoTime(page)).toBeGreaterThan(kept + 2)
  await menu(page)
  const entry = page.getByRole('menuitem', { name: /^Report a problem/ })
  await entry.click()
  await expect(entry).toContainText('Sent')
  const [r] = problemReports(gateway.stateDir)
  expect(r.text).toContain(` ${kept.toFixed(1)}-end\n`)
  expect(r.text).toMatch(/hls seek-back drop \w+ \d+\.\d-end\n/)
})

const TV = { 'streamiq.settings.tv': '1' }

test('TV mode (#1164): the player fills the screen; Back leaves it to the item page @player', async ({
  paired,
}) => {
  const { page } = paired
  await page.setViewportSize({ width: 1920, height: 1080 })
  await arrange(page, TV)
  await play(page)
  await expect(page).toHaveURL(/\/play\//)
  await fillsScreen(page)
  await expect(async () => {
    await page.keyboard.press('Escape') // hides a shown bar first
    await expect(page).toHaveURL(/\/i\/[^/]+$/, { timeout: 1000 })
  }).toPass()
  await expect(page.getByRole('banner')).toBeVisible()
})

test('TV mode (#1164): an error lies over the picture, the D-pad reaches Send report and the dock below; Back exits @player', async ({
  paired,
}) => {
  const { page, gateway } = paired
  await page.setViewportSize({ width: 1920, height: 1080 })
  await arrange(page, { ...TV, ...DIAG })
  await play(page)
  const dock = page.locator('.dock')
  const dockTop = async () => must(await dock.boundingBox(), 'dock').y
  await fillsScreen(page, await dockTop())
  await openDock(page)
  await expect.poll(dockTop).toBeLessThan(700)
  await fillsScreen(page, await dockTop())
  await page.locator('.dock-bar').click() // collapsed again
  const url = new URL(page.url())
  url.searchParams.set('fail', '9') // ends in a playback error
  await page.goto(url.href)
  const error = page.locator('.player').getByRole('alert')
  await expect(error).toContainText('Playback failed', { timeout: 60_000 })
  await fillsScreen(page, await dockTop())
  // Dock open, the player short: the error gives way, the buttons don't.
  await openDock(page)
  await expect.poll(dockTop).toBeLessThan(700)
  const gear = page.getByRole('button', { name: 'Playback options' })
  const gearEnd = async () => {
    const b = must(await gear.boundingBox(), 'gear')
    return b.y + b.height
  }
  // As tall as an error gets: a detail line, Retry and the report's status.
  await error.evaluate((e) => {
    for (let i = 0; i < 4; i++) e.append(document.createElement('hr'), 'x')
  })
  expect(await gearEnd()).toBeLessThanOrEqual(await dockTop())
  await page.locator('.dock-bar').click()
  const send = error.getByRole('button', { name: 'Send report' })
  await page.locator('.player').focus()
  // Play, the seek bar, then the error's row: its first button, right to the last.
  for (const key of ['ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowRight'])
    await page.keyboard.press(key)
  await expect(send).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(error).toContainText('Sent')
  expect(problemReports(gateway.stateDir)).toHaveLength(1)
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown')
  await expect(page.locator('.dock-bar')).toBeFocused()
  await page.locator('.player').focus()
  await page.keyboard.press('Escape') // the bar can't hide: one press
  await expect(page).not.toHaveURL(/\/play\//)
})

test('TV mode (#1164): autoplay blocked: Press play over the picture, OK starts it @player', async ({
  paired,
}) => {
  const { page } = paired
  await page.setViewportSize({ width: 1920, height: 1080 })
  await arrange(page, TV)
  await play(page)
  await page.addInitScript(() => {
    let pressed = false
    addEventListener('keydown', () => (pressed = true), true)
    const start = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      return pressed
        ? start.call(this)
        : Promise.reject(new DOMException('test', 'NotAllowedError'))
    }
  })
  await page.reload()
  const hint = page.locator('.player').getByText('Press play to start')
  await expect(hint).toBeInViewport()
  await fillsScreen(page)
  await page.keyboard.press('Enter') // Play has the focus
  await expect(hint).toHaveCount(0)
  await expect.poll(() => videoTime(page)).toBeGreaterThan(1)
})

test('forward buffer (#1071): half the budget once TV mode is on @player', async ({
  paired,
}) => {
  const { page, gateway } = paired
  await play(page, CLIP, 3)
  await page.evaluate(() => localStorage.setItem('streamiq.settings.tv', '1'))
  await page.goto(page.url().replace(/\/i\/[^?]+\?play=/, '/play/')) // TV mode's player
  await expect.poll(() => videoTime(page)).toBeGreaterThan(0)
  await page.keyboard.press('ArrowDown') // the bar up
  await menu(page)
  const entry = page.getByRole('menuitem', { name: /^Report a problem/ })
  await entry.click()
  await expect(entry).toContainText('Sent')
  // Read back from the hls.js instance of each load.
  const [r] = problemReports(gateway.stateDir)
  expect(r.text).toMatch(
    /\nprevious run: events \(\d+\):\n[\s\S]*hls forward budget: 60 MB\n[\s\S]*\nevents \(\d+\):\n[\s\S]*hls forward budget: 30 MB\n/,
  )
})

test("transmux worker (#1046): hls.js remuxes in its worker, a file of the app's own origin @player", async ({
  paired,
}) => {
  const { page } = paired
  await play(page)
  // The build serves it as /assets/hls.worker-<hash>.js.
  const workers = page.workers().map((w) => new URL(w.url()))
  expect(workers.map((u) => u.pathname)).toContainEqual(
    expect.stringMatching(WORKER),
  )
  for (const u of workers) expect(u.origin).toBe(new URL(page.url()).origin)
})

test('transmux worker unavailable (#1046): plays on the main thread, the failure in the problem report @player', async ({
  paired,
}) => {
  const { page, gateway } = paired
  await page.route(WORKER, (r) => r.abort())
  await play(page, CLIP, 3)
  await menu(page)
  const entry = page.getByRole('menuitem', { name: /^Report a problem/ })
  await entry.click()
  await expect(entry).toContainText('Sent')
  const [r] = problemReports(gateway.stateDir)
  expect(r.text).toContain(
    'hls error: internalException (worker failed, remuxing on the main thread)',
  )
  // Every SourceBuffer's ranges follow each hls error.
  expect(r.text).toMatch(
    /hls error: internalException \(worker failed[^\n]*\n[^\n]*hls ranges: /,
  )
})

test('hidden bar (#1047): no getStats() and no route request while it is hidden; back at once when it shows, each only if stale @player', async ({
  paired,
}) => {
  const { page } = paired
  await page.addInitScript(() => {
    const w = window as unknown as { stats: number; routes: number }
    w.stats = w.routes = 0
    const get = RTCPeerConnection.prototype.getStats
    RTCPeerConnection.prototype.getStats = function (...a) {
      w.stats++
      return get.apply(this, a)
    }
    const create = RTCPeerConnection.prototype.createDataChannel
    RTCPeerConnection.prototype.createDataChannel = function (l, o) {
      if (l.startsWith('req:/streamiq/route')) w.routes++
      return create.call(this, l, o)
    }
  })
  await page.reload()
  await play(page, LONG)
  const counts = () =>
    page.evaluate(() => {
      const w = window as unknown as { stats: number; routes: number }
      return { stats: w.stats, routes: w.routes }
    })
  const bar = page.locator('.player .bar')
  const box = must(await page.locator('.player').boundingBox(), 'player box')
  let x = 0
  const show = () =>
    page.mouse.move(box.x + box.width / 2 + (x ^= 1), box.y + box.height / 2)
  /** Waits until secs more of the video have played: the clock it runs on. */
  const played = async (secs: number) => {
    const t = await videoTime(page)
    await expect
      .poll(() => videoTime(page), { timeout: secs * 1000 + 10_000 })
      .toBeGreaterThan(t + secs)
  }
  // Shown at the start, hidden after HIDE_MS without a pointer move.
  await expect(bar).toHaveAttribute('data-shown', 'false', { timeout: 10_000 })
  const before = await counts()
  await played(11) // past the route's 10 s
  expect(await counts()).toEqual(before)
  // Up again: both are older than their interval, one read each at once...
  await show()
  await expect(bar).toHaveAttribute('data-shown', 'true')
  await expect.poll(counts).toEqual({
    stats: before.stats + 1,
    routes: before.routes + 1,
  })
  // Hidden (HIDE_MS) and up again within 10 s of that route read: none again.
  await expect(bar).toHaveAttribute('data-shown', 'false', { timeout: 10_000 })
  await show()
  await expect(bar).toHaveAttribute('data-shown', 'true')
  await played(1)
  const now = await counts()
  expect(now.routes).toBe(before.routes + 1)
  // getStats() every 2 s while the bar stays up, paused included.
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect
    .poll(async () => (await show(), (await counts()).stats))
    .toBeGreaterThanOrEqual(now.stats + 2)
})

test('diagnostics off (#1049): no flag read per changed() during playback; ?debug brings the dock without a reload @player @diagnostics', async ({
  paired,
}) => {
  const { page } = paired
  await page.addInitScript(() => {
    const w = window as unknown as { flagReads: number }
    w.flagReads = 0
    const get = Storage.prototype.getItem
    Storage.prototype.getItem = function (k) {
      if (k === 'streamiq.debug' || k === 'streamiq.dock') w.flagReads++
      return get.call(this, k)
    }
  })
  await play(page, LONG)
  // diag.ts's change counter.
  const changes = () =>
    page.evaluate(() =>
      (
        window as unknown as { streamiqDiag: { snapshot: () => number } }
      ).streamiqDiag.snapshot(),
    )
  const reads = () =>
    page.evaluate(() => (window as unknown as { flagReads: number }).flagReads)
  const [c0, r0] = [await changes(), await reads()]
  const t0 = await videoTime(page)
  await expect
    .poll(() => videoTime(page), { timeout: 15_000 })
    .toBeGreaterThan(t0 + 3)
  // The video watcher: 1/s, so ~3 s of video can give exactly 3: wait for the 4th.
  await expect.poll(changes).toBeGreaterThan(c0 + 3)
  expect(await reads()).toBe(r0)

  const dock = page.getByRole('complementary', { name: 'Diagnostics' })
  await expect(dock).toHaveCount(0)
  await page.evaluate(() => {
    ;(window as unknown as { kept: boolean }).kept = true
    const q = location.search ? `${location.search}&` : '?' // keeps ?play=
    history.pushState(history.state, '', `${location.pathname}${q}debug`)
    dispatchEvent(new PopStateEvent('popstate', { state: history.state }))
  })
  await expect(dock).toBeVisible()
  expect(
    await page.evaluate(() => (window as unknown as { kept?: boolean }).kept),
  ).toBe(true) // no reload
})

test('hidden bar (#1048): no write in its DOM while it is hidden; current at once when it shows; whole seconds while it is up @player', async ({
  paired,
}) => {
  const { page } = paired
  await play(page, LONG)
  const bar = page.locator('.player .bar')
  const seek = page.getByRole('slider', { name: 'Seek' })
  const box = must(await page.locator('.player').boundingBox(), 'player box')
  let x = 0
  const show = () =>
    page.mouse.move(box.x + box.width / 2 + (x ^= 1), box.y + box.height / 2)
  await expect(bar).toHaveAttribute('data-shown', 'false', { timeout: 10_000 })
  // Every attribute, style and text write under the top row (seek row, menu,
  // buttons); the seek fill's apart. The top row's privacy badge follows the
  // route, which a read just after the hide can change.
  await page.evaluate(() => {
    const w = window as unknown as { writes: number; fills: number }
    w.writes = w.fills = 0
    const el = document.querySelector('.player .bar .bottom') as Element
    new MutationObserver((ms) =>
      ms.forEach((m) => {
        w.writes++
        if (
          m.attributeName === 'style' &&
          (m.target as Element).matches('[data-seek]')
        )
          w.fills++
      }),
    ).observe(el, {
      subtree: true,
      attributes: true,
      characterData: true,
      childList: true,
    })
  })
  const counts = () =>
    page.evaluate(() => {
      const w = window as unknown as { writes: number; fills: number }
      return { writes: w.writes, fills: w.fills }
    })
  const t0 = await videoTime(page)
  await expect
    .poll(() => videoTime(page), { timeout: 15_000 })
    .toBeGreaterThan(t0 + 3)
  expect((await counts()).writes).toBe(0)

  // Paused and seeked while hidden: the bar has it the moment it shows.
  await page.locator('video').evaluate(async (v: HTMLVideoElement) => {
    v.pause()
    v.currentTime = 50.6
    await new Promise((r) => v.addEventListener('seeked', r, { once: true }))
  })
  await expect.poll(() => videoTime(page)).toBeGreaterThan(50)
  await show()
  await expect(bar).toHaveAttribute('data-shown', 'true')
  await expect(seek).toHaveValue('50')
  await expect(seek).toHaveAttribute('style', /--p: ?41\.66/) // 50 of 120 s
  await expect(bar.locator('.time')).toHaveText(/^0:50 \//)

  // Up while it plays: the fill moves once per whole second, not per timeupdate.
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  const t1 = await videoTime(page)
  const before = await counts()
  await expect
    .poll(async () => (await show(), videoTime(page)), { timeout: 15_000 })
    .toBeGreaterThan(t1 + 3)
  const secs = (await videoTime(page)) - t1
  const fills = (await counts()).fills - before.fills
  expect(fills).toBeGreaterThanOrEqual(2)
  expect(fills).toBeLessThanOrEqual(Math.ceil(secs) + 1)
})
