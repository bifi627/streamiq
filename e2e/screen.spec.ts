// Screen mode, on a paired browser with its own gateway
// (fixtures.ts `paired`): the entry, Play on…, the phone remote's commands, two
// phones, starting + a seek + a pause (phone's, TV's) while the TV loads, the TV's pause icon, few state posts, a dropped tunnel, jump scares (marks, hint, list), the remote button, the next-episode countdown (+ its mirror on the phone), closing, the D-pad after Leave, TV mode's full viewport while it plays. TV = the fixture's page; phones = more tabs of the same
// paired browser (each its own tunnel session); German: the waiting screen, the
// TV's player bar and the remote read German. Refusals, another user's screen
// and the relay between sessions are Go tests (screen/screen_test.go,
// sessions_test.go); the TV mode toggle is shell.spec's, the player's own
// controls player.spec's.
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import {
  appUrl,
  fillsScreen,
  holdRequests,
  keepPcs,
  openGateway,
  openLibrary,
  pitch,
  toEnd,
  videoTime,
  viaTunnel,
} from './helpers.ts'
import { must } from './must.ts'

const CLIP = 'streamiq e2e clip' // 30 s, English 440 Hz + German 880 Hz, .en.srt

// The diagnostics dock, open, on the TV and the phones (diag.ts; one context,
// one localStorage): a failure's trace shows their event log, pc state and why
// a screen ended.
test.beforeEach(async ({ paired: { page } }) => {
  await page.context().addInitScript(() => {
    localStorage.setItem('streamiq.debug', '1')
    localStorage.setItem('streamiq.dock', '1')
  })
  await page.reload()
})

/** TV on its gateway's library → the screen route (TV mode's top bar link,
 * without TV mode: the phones share its localStorage); the screen's name. */
async function useAsScreen(tv: Page) {
  await openLibrary(tv)
  await tv.goto(`${tv.url()}/screen`)
  const waiting = tv.getByRole('heading', { name: /^Screen: / })
  await expect(waiting).toBeVisible()
  return must(await waiting.textContent(), 'screen heading text').replace(
    'Screen: ',
    '',
  )
}

/** A phone: a new tab on the TV's gateway library, Movies, the clip's page. */
async function phoneAt(tv: Page) {
  const phone = await tv.context().newPage()
  await keepPcs(phone) // viaTunnel
  await phone.goto(tv.url().replace(/\/screen$/, ''))
  await phone.getByRole('button', { name: /Movies/ }).click()
  await phone.getByRole('button', { name: /streamiq e2e clip/ }).click()
  return phone
}

/** Play on…'s native picker on the phone's title page. */
const playOn = (phone: Page) =>
  phone.getByRole('combobox', { name: 'Play on…' })

/** The TV as a screen, a phone playing the clip on it: the phone's Remote open. */
async function cast(tv: Page) {
  const name = await useAsScreen(tv)
  const phone = await phoneAt(tv)
  await playOn(phone).selectOption({ label: name })
  await expect(
    phone.getByRole('heading', { name: `Remote: ${name}` }),
  ).toBeVisible()
  await expect.poll(() => videoTime(tv), { timeout: 30_000 }).toBeGreaterThan(1)
  return { name, phone }
}

/** A second phone on the playing screen: Play on… → its Remote. */
async function secondPhone(tv: Page, name: string) {
  const phone = await phoneAt(tv)
  await playOn(phone).selectOption({ label: `Remote: ${name}` })
  return phone
}

const paused = (tv: Page) =>
  tv.locator('video').evaluate((v: HTMLVideoElement) => v.paused)

/** The TV's pause icon. */
const pauseIcon = (tv: Page) => tv.getByRole('status', { name: 'Paused' })

/** The TV's showing subtitle cues, joined. */
const cue = (tv: Page) =>
  tv.locator('video').evaluate((v: HTMLVideoElement) =>
    [...v.textTracks]
      .filter((t) => t.mode === 'showing')
      .flatMap((t) => [...(t.activeCues ?? [])])
      .map((c) => (c as VTTCue).text)
      .join(),
  )

test('entry (#248, #872, #870): the top bar in TV mode only, not on the web gateway page @player', async ({
  paired,
}) => {
  const { page } = paired
  const bar = page.getByRole('banner').getByRole('link', {
    name: 'Use as screen',
  })
  await openLibrary(page)
  await expect(page.getByRole('link', { name: 'Use as screen' })).toHaveCount(0)
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Gateways' })
    .click()
  await openGateway(page)
  await expect(page.getByRole('link', { name: 'Use as screen' })).toHaveCount(0)
  await page.addInitScript(() =>
    localStorage.setItem('streamiq.settings.tv', '1'),
  )
  await page.reload()
  await page.getByRole('link', { name: 'Settings' }).click()
  await bar.click() // every page, on the active gateway
  await expect(page.getByRole('heading', { name: /^Screen: / })).toBeVisible()
  await expect(bar).toHaveCount(0)
})

test('Play on… (#180): the waiting screen, a phone plays on it @player', async ({
  paired,
}) => {
  const { page: tv } = paired
  const name = await useAsScreen(tv)
  await expect(tv.getByText(`Play on ${name}`)).toBeVisible()
  const phone = await phoneAt(tv)
  await playOn(phone).selectOption({ label: name })
  await expect(
    phone.getByRole('heading', { name: `Remote: ${name}` }),
  ).toBeVisible()
  await expect(tv.getByText('Controlled from your phone')).toBeVisible()
  await expect.poll(() => videoTime(tv), { timeout: 30_000 }).toBeGreaterThan(1)
  // The TV's state reaches the phone: title, playing.
  await expect(phone.getByRole('heading', { name: CLIP })).toBeVisible()
  await expect(phone.getByRole('button', { name: 'Pause' })).toBeVisible()
})

test('remote commands (#181): play / pause, audio, subtitles, position, ±10 s, stop @player', async ({
  paired,
}) => {
  const { page: tv } = paired
  const { phone } = await cast(tv)
  const button = (name: string) =>
    phone.getByRole('button', { name, exact: true })
  // A failed command's error shows until a command works: the next
  // command channel throws once; the poll's (req:/streamiq/screens) doesn't.
  await phone.evaluate(() => {
    const p = RTCPeerConnection.prototype
    const create = p.createDataChannel
    p.createDataChannel = function (label, ...rest) {
      if (!label.startsWith('req:/streamiq/screens/'))
        return create.call(this, label, ...rest)
      p.createDataChannel = create
      throw new Error('e2e: command lost')
    }
  })
  const lost = phone.getByRole('main').getByText(/e2e: command lost/) // not the open dock's copy
  await button('Pause').click()
  await expect(lost).toBeVisible()
  expect(await paused(tv)).toBe(false)
  await button('Pause').click()
  await expect.poll(() => paused(tv)).toBe(true)
  await expect(lost).toBeHidden()
  await expect(button('Play')).toBeVisible() // the poll has the paused state
  await expect(pauseIcon(tv)).toBeVisible()
  // An outage: poll and command both fail; once the gateway is back, the
  // command's error doesn't show up under a working remote.
  await phone.evaluate(() => {
    const p = RTCPeerConnection.prototype
    const create = p.createDataChannel
    const w = window as { e2eDown?: boolean }
    w.e2eDown = true
    p.createDataChannel = function (label, ...rest) {
      if (!w.e2eDown || !label.startsWith('req:/streamiq/screens'))
        return create.call(this, label, ...rest)
      throw new Error('e2e: gateway down')
    }
  })
  const down = phone.getByRole('main').getByText(/e2e: gateway down/)
  await expect(down).toBeVisible() // the poll's
  await button('Play').click()
  await phone.evaluate(
    () => ((window as { e2eDown?: boolean }).e2eDown = false),
  )
  await expect(down).toBeHidden()
  expect(await paused(tv)).toBe(true)
  await button('Play').click()
  await expect.poll(() => paused(tv)).toBe(false)
  await expect(button('Pause')).toBeVisible()
  await expect(pauseIcon(tv)).toHaveCount(0)
  // Audio while playing, early in the 30 s clip: German = 880 Hz on the TV.
  const de = await phone.evaluate(
    () =>
      new Intl.DisplayNames(undefined, { type: 'language' }).of('deu') ?? 'deu',
  )
  const audio = phone.getByLabel('Audio')
  await audio.selectOption(
    must(
      await audio.locator('option', { hasText: de }).getAttribute('value'),
      `${de} audio option value`,
    ),
  )
  await expect.poll(() => pitch(tv), { timeout: 30_000 }).toBeCloseTo(880, -2)
  // From here paused: a track pick keeps a paused TV paused, and seeks move
  // the playhead by the command alone.
  await button('Pause').click()
  await expect.poll(() => paused(tv)).toBe(true)
  // Subtitles: the clip's cue (0–30 s) shows on the TV.
  await phone.getByLabel('Subtitles').selectOption({ index: 1 })
  await expect
    .poll(() => cue(tv), { timeout: 15_000 })
    .toBe('streamiq e2e subtitle')
  expect(await paused(tv)).toBe(true)
  await phone.getByLabel('Position').fill('20')
  await expect.poll(() => videoTime(tv)).toBeGreaterThan(19.5)
  await expect(phone.getByText(/^0:2\d \/ 0:30$/)).toBeVisible()
  await button('−10 s').click()
  await expect.poll(() => videoTime(tv)).toBeLessThan(11)
  await button('+10 s').click()
  await expect.poll(() => videoTime(tv)).toBeGreaterThan(19.5)
  await button('Stop').click()
  await expect(tv.getByRole('heading', { name: /^Screen: / })).toBeVisible()
  await expect(phone.getByText('Nothing playing.')).toBeVisible()
})

test('while the TV loads (#1161): the remote says starting; idle after a stop or opened by itself @player', async ({
  paired,
}) => {
  const { page: tv } = paired
  const { held, release } = await holdRequests(tv, /\/streamiq\/screen\/state/)
  const name = await useAsScreen(tv)
  const phone = await phoneAt(tv)
  const starting = phone.getByText(`Starting on ${name}…`)
  const idle = phone.getByText('Nothing playing.')
  await held()
  await playOn(phone).selectOption({ label: name })
  await expect(starting).toBeVisible()
  await expect(idle).toHaveCount(0)
  await release()
  await expect(phone.getByRole('heading', { name: CLIP })).toBeVisible()
  await phone.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(idle.or(starting)).toBeVisible()
  await expect(idle).toBeVisible({ timeout: 1 }) // not after the 15 s
  await phone.reload() // a remote opened without a pick
  await expect(idle.or(starting)).toBeVisible()
  await expect(idle).toBeVisible({ timeout: 1 })
})

test("a phone's seek while the TV loads (#1200): on the TV's clock at once, and playback starts there @player", async ({
  paired,
}) => {
  const { page: tv } = paired
  const { held, release } = await holdRequests(tv, /\/PlaybackInfo/)
  const name = await useAsScreen(tv)
  const phone = await phoneAt(tv)
  await playOn(phone).selectOption({ label: name })
  const clock = tv.locator('.player .time')
  await expect(clock).toHaveText('0:00 / 0:30')
  await phone.getByLabel('Position').fill('20')
  await expect(clock).toHaveText('0:20 / 0:30')
  expect(await videoTime(tv)).toBe(-1) // still loading
  await release(/\/hls1\//)
  await held() // hls.js is attached and waits for its first segment
  await phone.getByLabel('Position').fill('10')
  await expect(clock).toHaveText('0:10 / 0:30')
  expect(await videoTime(tv)).toBe(-1)
  await release()
  await expect
    .poll(() => videoTime(tv), { timeout: 30_000 })
    .toBeGreaterThan(9.5)
  expect(await videoTime(tv)).toBeLessThan(16)
})

test('a phone pauses while the TV loads (#1161): the TV shows the pause icon, not "Press play" @player', async ({
  paired,
}) => {
  const { page: tv } = paired
  const { held, release } = await holdRequests(tv, /\/hls1\//)
  const name = await useAsScreen(tv)
  const phone = await phoneAt(tv)
  await playOn(phone).selectOption({ label: name })
  await held() // play() waits for the first segment
  await expect.poll(() => paused(tv)).toBe(false)
  await phone.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect.poll(() => paused(tv)).toBe(true)
  await expect(pauseIcon(tv)).toHaveCount(0) // no picture yet
  await release()
  await expect(pauseIcon(tv)).toBeVisible({ timeout: 30_000 })
  await expect(tv.getByText('Press play to start')).toHaveCount(0)
})

test('a pause on the TV while it loads (#1210): the phone shows it, a reload keeps it @player', async ({
  paired,
}) => {
  const { page: tv } = paired
  const { held, release } = await holdRequests(tv, /\/hls1\//)
  const name = await useAsScreen(tv)
  const phone = await phoneAt(tv)
  await playOn(phone).selectOption({ label: name })
  await held()
  await expect.poll(() => paused(tv)).toBe(false)
  await tv.keyboard.press('k')
  await expect.poll(() => paused(tv)).toBe(true)
  await expect(
    phone.getByRole('button', { name: 'Play', exact: true }),
  ).toBeVisible()
  expect(await videoTime(tv)).toBe(-1) // still loading
  const audio = phone.getByLabel('Audio')
  await audio.selectOption(
    must(
      await audio.locator('option:not(:checked)').first().getAttribute('value'),
      'other audio option value',
    ),
  )
  await expect(tv.getByText(/audio: switch to stream/)).toBeVisible()
  await release()
  await expect(pauseIcon(tv)).toBeVisible({ timeout: 30_000 })
  expect(await paused(tv)).toBe(true)
})

test('a pause on the TV before a stream is attached (#1210): at the start and in a reload; twice changes nothing @player', async ({
  paired,
}) => {
  const { page: tv } = paired
  const { held, release } = await holdRequests(tv, /\/PlaybackInfo/)
  const name = await useAsScreen(tv)
  const phone = await phoneAt(tv)
  const button = (n: string) =>
    phone.getByRole('button', { name: n, exact: true })
  await playOn(phone).selectOption({ label: name })
  await held()
  await tv.keyboard.press('k')
  await expect(button('Play')).toBeVisible()
  await tv.keyboard.press('k')
  await expect(button('Pause')).toBeVisible()
  await release()
  await expect.poll(() => videoTime(tv), { timeout: 30_000 }).toBeGreaterThan(0)
  expect(await paused(tv)).toBe(false)

  await release(/\/PlaybackInfo/) // holds the reload's
  const audio = phone.getByLabel('Audio')
  await audio.selectOption(
    must(
      await audio.locator('option:not(:checked)').first().getAttribute('value'),
      'other audio option value',
    ),
  )
  await held()
  await tv.keyboard.press('k')
  await expect(button('Play')).toBeVisible()
  await release()
  await expect(pauseIcon(tv)).toBeVisible({ timeout: 30_000 })
  expect(await paused(tv)).toBe(true)
})

test('steady playback posts its state at most twice in 15 s (#1073), the remote still moves every second @player', async ({
  paired,
}) => {
  const { page: tv } = paired
  await tv.addInitScript(() => {
    const w = window as { statePosts?: number }
    w.statePosts = 0
    const create = RTCPeerConnection.prototype.createDataChannel
    RTCPeerConnection.prototype.createDataChannel = function (label, o) {
      if (label === 'req:/streamiq/screen/state')
        w.statePosts = (w.statePosts ?? 0) + 1
      return create.call(this, label, o)
    }
  })
  await tv.reload()
  const { phone } = await cast(tv)
  await expect.poll(() => videoTime(tv)).toBeGreaterThan(3) // past the start
  const posts = () =>
    tv.evaluate(() => (window as { statePosts?: number }).statePosts ?? 0)
  const before = await posts()
  expect(before).toBeGreaterThan(0)
  const clock = phone.getByText(/^0:\d\d \/ 0:30$/)
  const seen = new Set<string>()
  const end = Date.now() + 15_000
  while (Date.now() < end) {
    seen.add((await clock.textContent()) ?? '')
    await phone.waitForTimeout(250)
  }
  expect((await posts()) - before).toBeLessThanOrEqual(2)
  expect(seen.size).toBeGreaterThanOrEqual(12)
})

test("two phones (#181): either one's command reaches the TV, both show it; so does the TV's own key @player", async ({
  paired,
}) => {
  const { page: tv } = paired
  const { name, phone } = await cast(tv)
  const phone2 = await secondPhone(tv, name)
  const both = (name: string, timeout?: number) =>
    Promise.all(
      [phone, phone2].map((p) =>
        expect(p.getByRole('button', { name, exact: true })).toBeVisible({
          timeout,
        }),
      ),
    )
  await both('Pause')
  await phone.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect.poll(() => paused(tv)).toBe(true)
  await both('Play')
  await phone2.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(() => paused(tv)).toBe(false)
  await both('Pause')
  // The TV's own remote (K = play/pause) shows on the phones within ~2.5 s.
  await tv.keyboard.press('k')
  await expect.poll(() => paused(tv)).toBe(true)
  await both('Play', 2_500)
  await expect(pauseIcon(tv)).toBeVisible()
  // Tracks and position from the second phone: the TV's state shows on the
  // first one too (not just the sender's own optimistic view).
  await phone2.getByLabel('Subtitles').selectOption({ index: 1 })
  await expect.poll(() => cue(tv), { timeout: 15_000 }).not.toBe('')
  for (const p of [phone, phone2])
    await expect(p.getByLabel('Subtitles')).not.toHaveValue('-1')
  await phone2.getByLabel('Position').fill('20')
  await expect.poll(() => videoTime(tv)).toBeGreaterThan(19.5)
  await expect(phone.getByText(/^0:2\d \/ 0:30$/)).toBeVisible()
})

test('jump scares: a whenjumpscare .srt on the remote marks the seek bar, the TV shows nothing @player', async ({
  paired,
}) => {
  const { page: tv } = paired
  const { phone } = await cast(tv)
  await phone.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect.poll(() => paused(tv)).toBe(true) // the clip doesn't end under the test
  const srt = (text: string) => ({
    name: 'warnings.srt',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(text),
  })
  // The button opens the device's file picker (the hidden input's chooser).
  const pick = async (f: ReturnType<typeof srt>) => {
    const chooser = phone.waitForEvent('filechooser')
    await phone
      .getByRole('button', { name: 'Jump scares', exact: true })
      .click()
    await (await chooser).setFiles(f)
  }
  const marks = phone.locator('.jumpscare-marks i')
  await pick(srt('1\n00:00:01,000 --> 00:00:02,000\nhello\n'))
  await expect(
    phone.getByText('No jump scares found in this file'),
  ).toBeVisible()
  await expect(marks).toHaveCount(0)
  await pick(
    srt(
      [
        '1',
        '00:00:15,000 --> 00:00:19,000',
        '⚠️ Major jumpscare approaching at 00:00:20',
        '',
        '2',
        '00:00:20,000 --> 00:00:24,000',
        '⚠️ Minor jumpscare approaching at 00:00:25',
      ].join('\r\n'),
    ),
  )
  await expect(marks).toHaveCount(2)
  await expect(phone.locator('.jumpscare-marks i.major')).toHaveCount(1)
  const hint = phone.getByText(/^Next jump scare in 0:\d\d \(major\)$/)
  await expect(hint).toBeVisible()
  await expect(
    phone.getByText('No jump scares found in this file'),
  ).toBeHidden()
  const rows = phone.locator('.jumpscare-list li')
  await expect(rows.first()).toBeHidden() // closed at first
  await phone.getByText('All jump scares (2)').click()
  await expect(rows).toHaveText(['0:20 · major', '0:25 · minor'])
  // Past the first scare (paused at ~2 s, +10 s twice): it reads as passed.
  for (let i = 0; i < 2; i++)
    await phone.getByRole('button', { name: '+10 s', exact: true }).click()
  await expect(rows).toHaveText(['0:20 · major · passed', '0:25 · minor'], {
    timeout: 10_000,
  })
  // Kept on this device: a reloaded remote still has them.
  await phone.reload()
  await expect(
    phone.getByText(/^Next jump scare in 0:\d\d \(minor\)$/), // past the major one
  ).toBeVisible()
  await expect(marks).toHaveCount(2)
  await expect(tv.locator('.jumpscare-marks')).toHaveCount(0)
  await expect(tv.getByText(/jump scare/i)).toHaveCount(0)
})

/** Library's remote button (RemoteButton.tsx): one playing screen = a
 * button, several = a picker. */
const remoteBtn = (p: Page) => p.getByRole('button', { name: /^Remote: / })
const remotePick = (p: Page) => p.getByRole('combobox', { name: 'Remote' })

test("remote button (#1029): back to a playing screen's remote; a picker for several; gone in TV mode and after a stop @player", async ({
  paired,
}) => {
  const { page: tv } = paired
  const { name, phone } = await cast(tv)
  const first = must(phone.url().match(/\/remote\/([^/]+)$/), 'screen id')[1]
  await phone.goBack() // the clip's page
  const itemId = must(phone.url().match(/\/i\/([^/?]+)/), 'item id')[1]
  await openLibrary(phone)
  await expect(remoteBtn(phone)).toHaveAccessibleName(`Remote: ${name}`)
  await remoteBtn(phone).click()
  await expect(
    phone.getByRole('heading', { name: `Remote: ${name}` }),
  ).toBeVisible()
  await phone.goBack() // Home
  // A second screen plays too, arranged over the tunnel.
  const tv2 = await tv.context().newPage()
  await tv2.goto(tv.url()) // the screen route
  await expect(tv2.getByRole('heading', { name: /^Screen: / })).toBeVisible()
  // Its heading shows before the gateway lists it.
  const idleScreen = async () =>
    (
      JSON.parse((await viaTunnel(phone, '/streamiq/screens')).body) as {
        id: string
        state: { itemId: string } | null
      }[]
    ).find((s) => !s.state?.itemId)
  await expect.poll(idleScreen).toBeTruthy()
  const second = must(await idleScreen(), 'the second screen').id
  await viaTunnel(phone, `/streamiq/screens/${second}`, {
    type: 'play',
    itemId,
  })
  await expect(remotePick(phone)).toBeVisible({ timeout: 15_000 }) // the 10 s poll
  await expect(remotePick(phone).locator('option:not([disabled])')).toHaveCount(
    2,
  )
  await remotePick(phone).selectOption(second)
  await expect(phone).toHaveURL(new RegExp(`/remote/${second}$`))
  await phone.goBack() // Home
  await viaTunnel(phone, `/streamiq/screens/${second}`, { type: 'stop' })
  await expect(remoteBtn(phone)).toBeVisible({ timeout: 15_000 })
  // TV mode, the cache still listing a playing screen: an in-app round trip
  // renders Home again.
  await phone.evaluate(() => localStorage.setItem('streamiq.settings.tv', '1'))
  await phone.getByRole('button', { name: /Movies/ }).click()
  await phone.goBack()
  await expect(phone.getByRole('button', { name: /Movies/ })).toBeVisible()
  await expect(remoteBtn(phone)).toHaveCount(0)
  await phone.evaluate(() => localStorage.removeItem('streamiq.settings.tv'))
  await phone.goForward()
  await phone.goBack()
  await expect(remoteBtn(phone)).toBeVisible()
  await viaTunnel(phone, `/streamiq/screens/${first}`, { type: 'stop' })
  await expect(remoteBtn(phone)).toHaveCount(0, { timeout: 15_000 })
})

test('closing: Back on the TV ends screen mode; the phones say so, Play on… is gone @player', async ({
  paired,
}) => {
  const { page: tv } = paired
  const { name, phone } = await cast(tv)
  const phone2 = await secondPhone(tv, name)
  const browsing = await phoneAt(tv) // a third tab on the clip's page
  await expect(playOn(browsing)).toBeVisible()
  // Arranged over the tunnel: back to the waiting screen.
  const screen = must(
    phone.url().match(/\/remote\/([^/]+)$/),
    'screen id in the URL',
  )[1]
  await viaTunnel(phone, `/streamiq/screens/${screen}`, { type: 'stop' })
  await expect(tv.getByRole('heading', { name: /^Screen: / })).toBeVisible()
  await tv.keyboard.press('Escape') // back where it was opened: the library
  await expect(tv).toHaveURL(/\/g\/[^/]+$/)
  for (const p of [phone, phone2])
    await expect(p.getByText('Screen closed.')).toBeVisible()
  expect(
    JSON.parse((await viaTunnel(phone, '/streamiq/screens')).body),
  ).toEqual([])
  // The open title page's poll (10 s) drops the closed screen.
  await expect(playOn(browsing)).toHaveCount(0, { timeout: 15_000 })
  await phone.getByRole('alert').getByRole('link', { name: 'Library' }).click() // not the nav's
  await phone.getByRole('button', { name: /Movies/ }).click()
  await phone.getByRole('button', { name: /streamiq e2e clip/ }).click()
  await expect(
    phone.getByRole('button', { name: /^(Play|Resume)$/ }),
  ).toBeVisible()
})

// The TV's tunnel drops (a network change): the screen gets a new tunnel
// and registers again, no "Screen mode ended" left up; Play on… finds it.
test('a dropped tunnel: the screen registers again, Play on… finds it @player', async ({
  paired,
}) => {
  const { page: tv } = paired
  await keepPcs(tv)
  await tv.reload()
  const name = await useAsScreen(tv)
  const screens = async () =>
    (
      JSON.parse((await viaTunnel(tv, '/streamiq/screens')).body) as {
        id: string
      }[]
    ).map((s) => s.id)
  await expect.poll(screens).toHaveLength(1)
  const [before] = await screens()
  await tv.evaluate(() =>
    (window as { pcs?: RTCPeerConnection[] }).pcs
      ?.findLast((x) => x.connectionState === 'connected')
      ?.close(),
  )
  // No tunnel until the new one is up: a request then fails, not yet replaced.
  const replaced = async () => {
    const ids = await screens().catch(() => [])
    return ids.length === 1 && ids[0] !== before
  }
  await expect.poll(replaced, { timeout: 30_000 }).toBe(true)
  await expect(
    tv.getByRole('heading', { name: `Screen: ${name}` }),
  ).toBeVisible()
  await expect(tv.getByRole('alert')).toHaveCount(0)
  const phone = await phoneAt(tv)
  await playOn(phone).selectOption({ label: name })
  await expect.poll(() => videoTime(tv), { timeout: 30_000 }).toBeGreaterThan(1)
})

// The waiting screen opens with nothing focused: the first OK only focuses
// Leave. Leave then unmounts it: focus falls to <body>, outside
// every D-pad container; the next arrow recovers it (focus.ts recoverFocus). The
// screen opens in-app from Gateways (TV mode's top bar), a page without
// autofocus to come back to.
test('Leave: not focused at first, the D-pad still works on the page it returns to @player', async ({
  paired,
}) => {
  const { page: tv } = paired
  await tv.addInitScript(() =>
    localStorage.setItem('streamiq.settings.tv', '1'),
  )
  await tv.reload()
  await openLibrary(tv) // the active gateway: the top bar's link
  await tv.goto(appUrl('/gateways'))
  await tv
    .getByRole('banner')
    .getByRole('link', { name: 'Use as screen' })
    .click()
  const leave = tv.getByRole('button', { name: 'Leave' })
  await expect(leave).toBeVisible()
  const onBody = () =>
    tv.evaluate(() => document.activeElement === document.body)
  expect(await onBody()).toBe(true)
  await tv.keyboard.press('Enter')
  await expect(leave).toBeFocused() // still in screen mode
  await tv.keyboard.press('Enter')
  await expect(tv.getByRole('heading', { level: 1 })).toHaveText('Gateways')
  expect(await onBody()).toBe(true)
  await tv.keyboard.press('ArrowDown')
  await expect.poll(onBody).toBe(false)
})

test('TV mode (#1164): a playing screen fills the viewport, "ended" over the picture; Back leads to the waiting screen @player', async ({
  paired,
}) => {
  const { page: tv } = paired
  await tv.setViewportSize({ width: 1920, height: 1080 })
  await keepPcs(tv)
  await tv.addInitScript(() => {
    localStorage.setItem('streamiq.settings.tv', '1')
    localStorage.setItem('streamiq.debug', '0')
    const create = RTCPeerConnection.prototype.createDataChannel
    RTCPeerConnection.prototype.createDataChannel = function (l, o) {
      const dc = create.call(this, l, o)
      if (l === 'req:/streamiq/screen')
        (window as { feed?: RTCDataChannel }).feed = dc
      return dc
    }
  })
  await tv.reload()
  await openLibrary(tv)
  await tv.getByRole('button', { name: /Movies/ }).click()
  await tv.getByRole('button', { name: CLIP }).click()
  const itemId = must(tv.url().match(/\/i\/([^/?]+)/), 'item id')[1]
  await tv.getByRole('link', { name: 'Use as screen' }).click()
  const waiting = tv.getByRole('heading', { name: /^Screen: / })
  await expect(waiting).toBeVisible()
  const [{ id }] = JSON.parse(
    (await viaTunnel(tv, '/streamiq/screens')).body,
  ) as { id: string }[]
  // Sent over the tunnel: a phone tab would share TV mode.
  const cast = () =>
    viaTunnel(tv, `/streamiq/screens/${id}`, { type: 'play', itemId })
  await cast()
  await expect.poll(() => videoTime(tv), { timeout: 30_000 }).toBeGreaterThan(1)
  await fillsScreen(tv)
  await expect(tv.getByText('📱')).toBeHidden()
  await expect(async () => {
    await tv.keyboard.press('Escape') // hides a shown bar first
    await expect(waiting).toBeVisible({ timeout: 1000 })
  }).toPass()
  await expect(tv.getByRole('banner')).toBeVisible()
  await cast()
  await expect(tv.locator('.player')).toBeVisible()
  await tv.evaluate(() => (window as { feed?: RTCDataChannel }).feed?.close())
  const ended = tv.getByRole('alert')
  await expect(ended).toBeInViewport()
  // Nothing covers it.
  const box = must(await ended.boundingBox(), 'ended')
  const on = await tv.evaluate(
    ([x, y]) => !!document.elementFromPoint(x, y)?.closest('[role=alert]'),
    [box.x + box.width / 2, box.y + box.height / 2],
  )
  expect(on).toBe(true)
  await fillsScreen(tv)
})

test('next episode (#1098): the TV counts down, the phone mirrors it; Play now, Cancel and 0 act on the TV; Autoplay off: none @player', async ({
  paired,
}) => {
  const { page: tv } = paired
  const name = await useAsScreen(tv)
  const phone = await tv.context().newPage()
  await keepPcs(phone)
  await phone.goto(tv.url().replace(/\/screen$/, ''))
  await phone.getByRole('button', { name: /Shows/ }).click()
  await phone.getByRole('button', { name: /StreamIQ Test Series/ }).click()
  await playOn(phone).first().selectOption({ label: name }) // the title's: S1 · E1
  const now = (ep: string) => tv.locator('.now p', { hasText: ep })
  const playing = async (ep: string) => {
    await expect(now(ep)).toBeVisible({ timeout: 20_000 })
    await expect
      .poll(() => videoTime(tv), { timeout: 30_000 })
      .toBeGreaterThan(1)
  }
  const card = tv.getByRole('dialog', { name: 'Up next' })
  const mirror = phone.getByRole('region', { name: 'Up next' })
  await playing('S1 · E1')

  // The phone's Play now plays the next one on the TV.
  await toEnd(tv)
  await expect(card).toContainText('S1 · E2')
  await expect(mirror).toContainText('S1 · E2')
  await expect(mirror).toContainText(/Next episode in \d+ s/)
  await mirror.getByRole('button', { name: 'Play now' }).click()
  await playing('S1 · E2')
  await expect(mirror).toHaveCount(0)

  // Nobody acts: at 0 the TV plays the next one, across seasons.
  await toEnd(tv)
  await expect(mirror).toContainText('S2 · E1')
  await playing('S2 · E1')
  await expect(mirror).toHaveCount(0)

  // The phone's Cancel: the TV stays on the episode's end.
  await toEnd(tv)
  await expect(mirror).toContainText('S2 · E2')
  await mirror.getByRole('button', { name: 'Cancel' }).click()
  await expect(card).toHaveCount(0)
  await expect(mirror).toHaveCount(0)
  await expect(now('S2 · E1')).toBeVisible()
  expect(
    await tv.locator('video').evaluate((v: HTMLVideoElement) => v.ended),
  ).toBe(true)

  // The TV's Autoplay off: its end works as before, on both.
  await tv.evaluate(() =>
    localStorage.setItem('streamiq.settings.autoplayOff', '1'),
  )
  await phone.getByRole('button', { name: 'Play', exact: true }).click() // from the start
  await playing('S2 · E1')
  await toEnd(tv)
  await expect
    .poll(() => tv.locator('video').evaluate((v: HTMLVideoElement) => v.ended))
    .toBe(true)
  await expect(
    phone.getByRole('button', { name: 'Play', exact: true }),
  ).toBeVisible() // its state arrived
  await expect(card).toHaveCount(0)
  await expect(mirror).toHaveCount(0)
})

test('German (#1142): the waiting screen, the player bar on the TV and the remote @player', async ({
  paired,
}) => {
  const { page: tv } = paired
  await openLibrary(tv)
  await tv.evaluate(() =>
    localStorage.setItem('streamiq.settings.language', 'de'),
  )
  await tv.goto(`${tv.url()}/screen`)
  const waiting = tv.getByRole('heading', { name: /^Bildschirm: / })
  await expect(waiting).toBeVisible()
  const name = must(await waiting.textContent(), 'screen heading').replace(
    'Bildschirm: ',
    '',
  )
  await expect(tv.getByRole('button', { name: 'Verlassen' })).toBeVisible()
  const phone = await phoneAt(tv)
  await phone
    .getByRole('combobox', { name: 'Abspielen auf…' })
    .selectOption({ label: name })
  await expect(
    phone.getByRole('heading', { name: `Fernbedienung: ${name}` }),
  ).toBeVisible()
  await expect(tv.getByText('Vom Handy gesteuert')).toBeVisible()
  // The bar may have hidden by now: its buttons are there either way.
  for (const label of ['Wiedergabeoptionen', 'Lautstärke', 'Vollbild'])
    await expect(tv.getByLabel(label, { exact: true })).toBeAttached()
  await expect(phone.getByRole('slider', { name: 'Position' })).toBeVisible()
  await expect(phone.getByRole('button', { name: 'Stopp' })).toBeVisible()
  await expect(phone.getByRole('button', { name: 'Jump Scares' })).toBeVisible()
})
