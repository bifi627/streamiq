// The library, on a paired browser with its own gateway (fixtures.ts
// `paired`): `/` → a gateway's library (one gateway; with two, the
// online one, also from the offline one's bookmark; Switch to the offline one holds), the nav's Library link, the
// shared session, search, cards (one height, title + year line, the folder grid's
// watched bar), folder deep links (title row + Back) + cache, Recently added,
// Continue watching's order (the spot, also on a phone) and click-through guard (none for a resumed playback), Next up, season tabs
// (with the title page's D-pad order)
// and watched marks (the end stops inline playback; left in the last 10 %), inline playback (an episode from Continue
// watching on its series' page, Back leaves and exit stays, page keys stay the page's, a phone), no speed test while browsing. Folder → movie → Play and the Resume spot are
// smoke.spec's; `/` with no gateway, artwork caching and the guest banner
// are elsewhere (shell spec, FE / Go tests). Favorites: the heart (also in TV mode) and its shelf;
// per user: multi-user.spec. Watch history: a view per playback after 10 s (a replay within 3 h
// is the same one), its page (also TV mode). Tags: chips, add/remove, TV mode read-only; seen by
// another member: multi-user.spec. The Library home's tag filter (also the D-pad in TV mode)
// and its keeping of the tags of items Jellyfin leaves out (the gateway's sweep: Go tests).
// Wishes: the view, wishing from an empty search, the admin's answers and count, the
// member's view and Home line, TV mode read-only (an old gateway hiding them: unit tests).
// Mark as watched / unwatched: Continue watching's spot and cards, a title page, an episode row (per user: multi-user.spec).
// German: Home (its spot's item type too), a title page and the Photos tab read German.
import type { Page, WebSocket } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import {
  appUrl,
  bursts,
  countBursts,
  exitInline,
  fakePin,
  join,
  keepPcs,
  openCategory,
  openLibrary as open,
  signUp,
  uniqueEmail,
  videoTime,
  viaTunnel,
  type User,
} from './helpers.ts'
import { must } from './must.ts'

const movies = (p: Page) => p.getByRole('button', { name: /Movies/ })
const recent = (p: Page) =>
  p.locator('section.shelf', {
    has: p.getByRole('heading', { name: 'Recently added' }),
  })
/** From a title page: Play (or Resume), plays past `secs`, exits back to
 * the title page. Leaving the player saves the position (whole seconds, the
 * click-through guard off unless the test sets it). */
async function play(p: Page, secs = 2) {
  await p.getByRole('button', { name: /^(Play|Resume)$/ }).click()
  await expect
    .poll(() => videoTime(p), { timeout: 30_000 })
    .toBeGreaterThan(secs)
  await exitInline(p)
}

test('home: with one gateway, / opens its library (#225) @library', async ({
  paired,
}) => {
  const { page, user } = paired
  const [g] = await user.api<{ id: string }[]>('/gateways')
  await page.goto(appUrl('/'))
  await expect(page).toHaveURL(appUrl(`/g/${g.id}`))
  await expect(movies(page)).toBeVisible()
})

/** A second, offline gateway, listed first. A fixed list: a fetch through the
 * route races the navigations (its response gets disposed). Returns both ids. */
async function withOffline(page: Page, user: User) {
  const list = await user.api<{ id: string; name: string }[]>('/gateways')
  const away = '00000000-0000-4000-8000-000000000861'
  await page.route('**/api/gateways', (route) =>
    route.fulfill({
      json: [{ ...list[0], id: away, name: 'Away', online: false }, ...list],
    }),
  )
  return { on: list[0].id, away }
}
const lastUsed = (p: Page) =>
  p.evaluate(() => localStorage.getItem('streamiq.lastGateway'))
const setLastUsed = (p: Page, id: string | null) =>
  p.evaluate(
    (x) =>
      x === null
        ? localStorage.removeItem('streamiq.lastGateway')
        : localStorage.setItem('streamiq.lastGateway', x),
    id,
  )
const tab = (p: Page, name: string) =>
  p.getByRole('navigation', { name: 'Main' }).getByRole('link', { name })

test("home: / and an offline gateway's bookmark open the online gateway, also over an offline last-used one; the pick is active, not stored (#861, #1191) @library", async ({
  paired,
}) => {
  const { page, user } = paired
  const { on, away } = await withOffline(page, user)
  for (const [path, last] of [
    ['/', null],
    ['/', away],
    [`/g/${away}`, null],
    [`/g/${away}`, away],
  ] as const) {
    await setLastUsed(page, last)
    await page.goto(appUrl(path))
    await expect(page).toHaveURL(appUrl(`/g/${on}`))
    await expect(movies(page)).toBeVisible()
    expect(await lastUsed(page)).toBe(last)
  }
  // Active for the rest of the page load: the Library tab, the badge, Use as screen.
  await tab(page, 'Settings').click()
  await expect(tab(page, 'Library')).toHaveAttribute('href', `/g/${on}`)
  await expect(
    page
      .locator('header .chip')
      .getByRole('button', { name: 'On your network' }),
  ).toBeVisible()
  await openCategory(page, 'Display')
  await page.getByLabel('TV mode').check()
  await expect(
    page.getByRole('link', { name: 'Use as screen' }),
  ).toHaveAttribute('href', `/g/${on}/screen`)
  await tab(page, 'Library').click()
  await expect(movies(page)).toBeVisible()
  expect(await lastUsed(page)).toBe(away)
})

test('home: a link below an offline gateway opens it; Switch to it holds for the page load (#1191) @library', async ({
  paired,
}) => {
  const { page, user } = paired
  const { on, away } = await withOffline(page, user)
  await setLastUsed(page, on)
  await page.goto(appUrl(`/g/${away}/photos`))
  await expect.poll(() => lastUsed(page)).toBe(away) // decided, as opened by hand
  await expect(page).toHaveURL(appUrl(`/g/${away}/photos`))

  await fakePin(page, away)
  await setLastUsed(page, null)
  await page.goto(appUrl('/'))
  await expect(page).toHaveURL(appUrl(`/g/${on}`))
  await tab(page, 'Gateways').click()
  await page
    .locator('ul.cards > li', { hasText: 'Away' })
    .getByRole('button', { name: 'Switch' })
    .click()
  expect(await lastUsed(page)).toBe(away)
  await tab(page, 'Library').click()
  await expect(page.getByRole('alert')).toBeVisible() // offline: its own error
  await expect(page).toHaveURL(appUrl(`/g/${away}`))
  await tab(page, 'Settings').click()
  await page.getByRole('link', { name: 'StreamIQ' }).click() // `/` inside the app
  await expect(page).toHaveURL(appUrl(`/g/${away}`))
})

test("nav: the Library link leads back to the gateway's library @library", async ({
  paired,
}) => {
  const { page } = paired
  const id = await open(page)
  const nav = page.getByRole('navigation', { name: 'Main' })
  await nav.getByRole('link', { name: 'Settings' }).click()
  await expect(page).toHaveURL(appUrl('/settings'))
  await nav.getByRole('link', { name: 'Library' }).click()
  await expect(page).toHaveURL(appUrl(`/g/${id}`))
  await expect(movies(page)).toBeVisible()
})

test('library → back → library within 30 s: one shared session (#152) @library', async ({
  paired,
}) => {
  const { page: a } = paired
  let rows = 0 // one broker socket per tunnel
  const count = (ws: WebSocket) => ws.url().endsWith('/broker/ws') && rows++
  // A fresh page: pairing left the card's own shared session open. Counted
  // once the shell badge's own check tunnel has answered.
  await a.reload()
  await expect(
    a.locator('header .chip').getByRole('button', { name: 'On your network' }),
  ).toBeVisible()
  a.on('websocket', count)
  await open(a)
  await expect(movies(a)).toBeVisible()
  await a
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Gateways' })
    .click()
  await open(a)
  a.off('websocket', count)
  expect(rows).toBe(1)
})

test('cards: one height, a one-line title and a year line; the folder grid shows the watched bar, no Play line (#994) @library', async ({
  paired,
}) => {
  const { page: a } = paired
  await keepPcs(a) // viaTunnel
  await a.reload()
  await open(a)
  const { Items } = JSON.parse(
    (
      await viaTunnel(
        a,
        '/Items?searchTerm=streamiq%20e2e&recursive=true&includeItemTypes=Movie',
      )
    ).body,
  ) as { Items: { Id: string; Name: string; ProductionYear?: number }[] }
  const by = (name: string) =>
    must(
      Items.find((i) => i.Name === name),
      name,
    )
  // No year in the fixtures' metadata: an empty line that keeps its height.
  const year = (name: string) => String(by(name).ProductionYear ?? ' ')
  const clip = 'streamiq e2e clip'
  const mp2 = 'streamiq e2e mp2 default'
  await expect(
    recent(a).getByRole('button', { name: clip }).locator('small.card-line'),
  ).toHaveText(year(clip))
  // Unstarted: no bar.
  await movies(a).click()
  const tile = (name: string) => a.locator('.poster-tile', { hasText: name })
  await expect(tile(mp2)).toBeVisible()
  await expect(a.locator('.poster-grid progress')).toHaveCount(0)
  // Arrange: the clip part-played, the mp2 one watched; the reload skips the
  // folder's cached listing.
  for (const [name, data] of [
    [clip, { PlaybackPositionTicks: 20_000_000 }],
    [mp2, { Played: true }],
  ] as const)
    expect(
      (await viaTunnel(a, `/UserItems/${by(name).Id}/UserData`, data)).status,
    ).toBe(200)
  await a.reload()
  await expect(tile(clip).locator('small.card-line')).toHaveText(year(clip))
  await expect(tile(clip).getByRole('progressbar')).toBeVisible()
  await expect(tile(mp2).getByRole('progressbar')).toHaveJSProperty(
    'position',
    1,
  )
  await expect(a.locator('.poster-grid')).not.toContainText(
    /\b(Play|Resume|Watched)\b/,
  )
  await expectFullPosters(a)
  // A title too long for the card is cut off, and every card is one height.
  await tile(clip)
    .locator('span.card-line')
    .evaluate((e) => (e.textContent = 'An overly long title '.repeat(8)))
  const heights = await a
    .locator('.poster-tile')
    .evaluateAll((es) => es.map((e) => e.getBoundingClientRect().height))
  // Whole px: a phone's fluid columns differ by a fraction of a pixel.
  expect(new Set(heights.map(Math.round)).size).toBe(1)
  const line = tile('An overly long title').locator('span.card-line')
  expect(await line.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true)
  await expect(line).toHaveCSS('text-overflow', 'ellipsis')
  // A phone's two columns stay one width with that title in one of them.
  await a.setViewportSize({ width: 390, height: 844 })
  const widths = await a
    .locator('.poster-tile')
    .evaluateAll((es) => es.map((e) => e.getBoundingClientRect().width))
  expect(new Set(widths.map(Math.round)).size).toBe(1)
  await expectFullPosters(a)
})

/** Every grid card's poster spans its card's width at 2:3 (not a
 * thin strip in a padded pill button). */
async function expectFullPosters(p: Page) {
  const boxes = await p.locator('.poster-tile').evaluateAll((es) =>
    es.map((e) => {
      const t = e.getBoundingClientRect()
      const r = (e.querySelector('.poster') ?? e).getBoundingClientRect()
      return { tile: t.width, w: r.width, h: r.height }
    }),
  )
  for (const b of boxes) {
    expect(b.w).toBeCloseTo(b.tile, 0)
    expect(b.w / b.h).toBeCloseTo(2 / 3, 1)
  }
}

test('folders: a deep link that survives a reload, back from the cache (#360) @library', async ({
  paired,
}) => {
  const { page: a } = paired
  const id = await open(a)
  await movies(a).click()
  await expect(a).toHaveURL(/\/g\/[^/]+\/i\/[^/]+$/) // folder deep link
  await a.reload() // restores the folder: item loaded by ID over a new tunnel
  // Title row: the folder's name + Back (to the library home), no breadcrumb.
  await expect(
    a.getByRole('heading', { level: 1, name: 'Movies' }),
  ).toBeVisible()
  await expect(a.getByRole('link', { name: 'Movies' })).toHaveCount(0)
  await a.getByRole('button', { name: 'Back' }).click()
  await expect(a).toHaveURL(appUrl(`/g/${id}`))
  await movies(a).click()
  await a.getByRole('button', { name: /streamiq e2e clip/ }).click()
  // Back to a folder seen < 5 min ago: from the query cache, no "Loading…"
  // and no tunnel request on the way.
  await a.getByRole('button', { name: /^(Play|Resume)$/ }).waitFor()
  await a.evaluate(() => {
    const w = window as unknown as { seen: string[] }
    w.seen = []
    const make = RTCPeerConnection.prototype.createDataChannel
    RTCPeerConnection.prototype.createDataChannel = function (l, o) {
      w.seen.push(l)
      return make.call(this, l, o)
    }
    new MutationObserver(
      () =>
        document.querySelector('[aria-label=Loading]') &&
        w.seen.push('Loading'),
    ).observe(document.body, { childList: true, subtree: true })
  })
  await a.goBack()
  await a.getByRole('button', { name: /streamiq e2e clip/ }).click()
  const seen = await a.evaluate(
    () => (window as unknown as { seen: string[] }).seen,
  )
  expect(
    seen.filter((l) => /Loading|req:\/Items(\?|\/[^/]+$)/.test(l)),
  ).toEqual([])
})

test('recently added: the fixture items; a movie opens its page (#204) @library', async ({
  paired,
}) => {
  const { page } = paired
  await open(page)
  const row = recent(page)
  for (const name of [
    'streamiq e2e clip',
    'streamiq e2e mp2 default',
    'StreamIQ Test Series',
  ])
    await expect(row.getByRole('button', { name })).toBeVisible()
  await row.getByRole('button', { name: 'streamiq e2e clip' }).click()
  await expect(page).toHaveURL(/\/g\/[^/]+\/i\/[^/]+$/) // not the player
  await expect(
    page.getByRole('heading', { level: 1, name: 'streamiq e2e clip' }),
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Play', exact: true }),
  ).toBeVisible()
})

test('search: results replace the shelves, ?q= survives Back, an episode names its series, no match says so (#993) @library', async ({
  paired,
}) => {
  const { page } = paired
  await open(page)
  const field = page.getByRole('searchbox', { name: 'Search' })
  await page.getByRole('button', { name: 'Search' }).click()
  const results = page.getByRole('region', { name: 'Search results' })
  await field.fill('Test Series')
  await expect(page).toHaveURL(/\?q=Test(\+|%20)Series$/)
  await expect(recent(page)).toBeHidden()
  await expect(
    results.getByRole('list', { name: 'Episodes' }).getByRole('button', {
      name: /S01E01.*StreamIQ Test Series · Season 1$/,
    }),
  ).toBeVisible()
  await results
    .getByRole('list', { name: 'Shows' })
    .getByRole('button', { name: /^StreamIQ Test Series(?!.*S0)/ })
    .click()
  await expect(page.getByRole('tablist', { name: 'Seasons' })).toBeVisible()
  await page.goBack()
  await expect(field).toHaveValue('Test Series')
  await expect(results).toBeVisible()
  // A section's heading folds it.
  const episodes = results.getByRole('list', { name: 'Episodes' })
  await results.locator('summary', { hasText: 'Episodes' }).click()
  await expect(episodes).toBeHidden()
  await results.locator('summary', { hasText: 'Episodes' }).click()
  await expect(episodes).toBeVisible()
  // An episode plays on its series' page, as from Recently added.
  await results.getByRole('button', { name: /S02E01/ }).click()
  await expect(page).toHaveURL(/\/i\/[^/?]+\?play=/)
  await page.goBack()
  await field.fill('zzzz-nothing')
  await expect(
    page.getByText('Nothing found for “zzzz-nothing”.'),
  ).toBeVisible()
  await field.fill('')
  await expect(recent(page)).toBeVisible()
  await expect(page).not.toHaveURL(/\?q=/)
  await field.fill('Test')
  await expect(page).toHaveURL(/\?q=Test$/)
  // The button closes it again and drops the term.
  await page.getByRole('button', { name: 'Search' }).click()
  await expect(field).toBeHidden()
  await expect(recent(page)).toBeVisible()
  await expect(page).not.toHaveURL(/\?q=/)
})

/** The fixture movies, by exact name → Jellyfin id. */
async function movieIds(p: Page) {
  const { body } = await viaTunnel(
    p,
    '/Items?searchTerm=streamiq%20e2e&recursive=true&includeItemTypes=Movie',
  )
  const { Items } = JSON.parse(body) as {
    Items: { Id: string; Name: string }[]
  }
  return (name: string) =>
    must(
      Items.find((i) => i.Name === name),
      name,
    ).Id
}

/** Arranges a part-played title (2 s in) over the tunnel: no player exit save to race. */
async function partPlayed(p: Page, id: string, at: string) {
  const r = await viaTunnel(p, `/UserItems/${id}/UserData`, {
    PlaybackPositionTicks: 20_000_000,
    LastPlayedDate: at,
  })
  expect(r.status).toBe(200)
}

test('a resumed playback saves on seek, pause and leaving without the 60 s minimum (#1163) @library', async ({
  paired,
}) => {
  const { page: a } = paired
  // Without the 10 s save tick: only the event under test can save.
  await a.addInitScript(() => {
    const every = window.setInterval.bind(window)
    window.setInterval = ((f: () => void, ms?: number) =>
      ms === 10_000 ? 0 : every(f, ms)) as typeof window.setInterval
  })
  await keepPcs(a) // viaTunnel
  await a.reload()
  await open(a)
  const clip = (await movieIds(a))('streamiq e2e clip')
  await partPlayed(a, clip, '2026-01-01T00:00:00Z')
  await a.evaluate(() => localStorage.setItem('streamiq.watchMin', '60'))
  await a.reload()
  await a.locator('.spot').getByRole('button', { name: 'Resume' }).click()
  await expect.poll(() => videoTime(a), { timeout: 30_000 }).toBeGreaterThan(2)
  const video = a.locator('video')
  const saved = async () => {
    const { body } = await viaTunnel(a, `/Items/${clip}`)
    const { UserData } = JSON.parse(body) as {
      UserData: { PlaybackPositionTicks: number }
    }
    return UserData.PlaybackPositionTicks / 10_000_000
  }
  await video.evaluate((v: HTMLVideoElement) => (v.currentTime = 10))
  await expect.poll(saved).toBeGreaterThanOrEqual(10)
  await expect.poll(() => videoTime(a)).toBeGreaterThan(12)
  const paused = await video.evaluate((v: HTMLVideoElement) => {
    v.pause()
    return Math.floor(v.currentTime)
  })
  await expect.poll(saved).toBe(paused)
  await video.evaluate((v: HTMLVideoElement) => v.play())
  await expect.poll(() => videoTime(a)).toBeGreaterThan(paused + 2)
  await exitInline(a)
  await expect.poll(saved).toBeGreaterThanOrEqual(paused + 2)
})

test('continue watching: newest first; the click-through guard keeps the order (#330) @library', async ({
  paired,
}) => {
  const { page: a } = paired
  await keepPcs(a) // viaTunnel
  await a.reload()
  await open(a)
  const tile = (name: string) => recent(a).getByRole('button', { name }).click()
  const spot = a.locator('.spot h2')
  const id = await movieIds(a)
  await partPlayed(a, id('streamiq e2e mp2 default'), '2026-01-02T00:00:00Z')
  await a.reload()
  await expect(spot).toHaveText('streamiq e2e mp2 default')
  // The guard: a playback from 0:00 shorter than 60 s saves nothing, also after a
  // skip, so the clip doesn't show up. Each save is a `req:/UserItems/<id>/UserData`
  // channel: record them, so a late exit save can't land after the reload below.
  await a.evaluate(() => {
    localStorage.setItem('streamiq.watchMin', '60')
    const w = window as unknown as { saves: string[] }
    w.saves = []
    const make = RTCPeerConnection.prototype.createDataChannel
    RTCPeerConnection.prototype.createDataChannel = function (l, o) {
      if (l.endsWith('/UserData')) w.saves.push(l)
      return make.call(this, l, o)
    }
  })
  await tile('streamiq e2e clip')
  await a.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(() => videoTime(a), { timeout: 30_000 }).toBeGreaterThan(1)
  await a
    .locator('video')
    .evaluate((v: HTMLVideoElement) => (v.currentTime = 15))
  await expect.poll(() => videoTime(a)).toBeGreaterThan(16)
  await exitInline(a)
  // The movie page's button waits for its refetch after the exit save.
  await expect(
    a.getByRole('button', { name: 'Play', exact: true }),
  ).toBeVisible()
  expect(
    await a.evaluate(() => (window as unknown as { saves: string[] }).saves),
  ).toEqual([])
  await a.goBack()
  await a.evaluate(() => localStorage.setItem('streamiq.watchMin', '0'))
  // Both part-played, the mp2 one played last, so it is the spot although the
  // clip sorts first by name.
  await partPlayed(a, id('streamiq e2e clip'), '2026-01-01T00:00:00Z')
  await a.reload()
  await expect(spot).toHaveText('streamiq e2e mp2 default')
  // A phone: the same spot, full width, with its meta and progress,
  // the rest below it.
  await a.setViewportSize({ width: 400, height: 800 })
  await expect(spot).toHaveText('streamiq e2e mp2 default')
  const box = must(await a.locator('.spot').boundingBox(), 'spot box')
  expect(box.width).toBeGreaterThan(300)
  await expect(a.locator('.spot-meta')).toHaveText(/left/)
  await expect(a.locator('.spot > progress')).toBeVisible()
  await expect(a.locator('.more b')).toHaveText(['streamiq e2e clip'])
  await expect(a.locator('.more progress')).toBeVisible()
})

test('search: a failed request shows the error, the field keeps focus when the term clears @library', async ({
  paired,
}) => {
  const { page } = paired
  await page.addInitScript(() => {
    const make = RTCPeerConnection.prototype.createDataChannel
    RTCPeerConnection.prototype.createDataChannel = function (l, o) {
      if (l.startsWith('req:/Items?searchTerm=nope'))
        throw new Error('e2e: no search')
      return make.call(this, l, o)
    }
  })
  await page.reload() // the init script runs on a load
  await open(page)
  const field = page.getByRole('searchbox', { name: 'Search' })
  await page.getByRole('button', { name: 'Search' }).click()
  await field.fill('nope')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(recent(page)).toBeHidden()
  await field.fill('')
  await expect(recent(page)).toBeVisible()
  await expect(field).toBeFocused()
})

test('continue watching: its error shows on a phone and a desktop @library', async ({
  paired,
}) => {
  const { page: a } = paired
  await a.addInitScript(() => {
    const make = RTCPeerConnection.prototype.createDataChannel
    RTCPeerConnection.prototype.createDataChannel = function (l, o) {
      if (l.startsWith('req:/UserItems/Resume'))
        throw new Error('e2e: no resume')
      return make.call(this, l, o)
    }
  })
  await a.reload() // the init script runs on a load
  await open(a)
  const row = a.locator('section.shelf', {
    has: a.getByRole('heading', { name: 'Continue watching' }),
  })
  await expect(row).toBeVisible()
  await expect(a.locator('.spot')).toHaveCount(0)
  await a.setViewportSize({ width: 400, height: 800 })
  await expect(row).toBeVisible()
})

test('seasons: tabs, Season 1 first with its episodes, D-pad hero → tabs → episodes (subtle ring outside TV mode), Season 2 on a click @library', async ({
  paired,
}) => {
  const { page } = paired
  await open(page)
  await recent(page)
    .getByRole('button', { name: 'StreamIQ Test Series' })
    .click()
  const tabs = page.getByRole('tablist', { name: 'Seasons' })
  const episodes = page
    .getByRole('tabpanel')
    .getByRole('list')
    .getByRole('listitem')
  await expect(tabs.getByRole('tab')).toHaveText(['Season 1', 'Season 2'])
  await expect(tabs.getByRole('tab', { selected: true })).toHaveText('Season 1')
  await expect(episodes).toHaveText([/S01E01/, /S01E02/])
  // D-pad: the hero card has first focus; Down → the season tabs → episodes.
  await expect(page.locator('button.hero')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  const tab = tabs.getByRole('tab', { selected: true })
  await expect(tab).toBeFocused()
  // A keyboard focus (:focus-visible): a subtle ring, 3 px in TV mode.
  const ring = () => tab.evaluate((el) => getComputedStyle(el).outlineWidth)
  expect(await ring()).toBe('2px')
  await page.evaluate(() => document.documentElement.classList.add('tv'))
  expect(await ring()).toBe('3px')
  await page.evaluate(() => document.documentElement.classList.remove('tv'))
  await page.keyboard.press('ArrowDown')
  await expect(episodes.first().getByRole('button').first()).toBeFocused()
  await tabs.getByRole('tab', { name: 'Season 2' }).click()
  await expect(tabs.getByRole('tab', { selected: true })).toHaveText('Season 2')
  await expect(episodes).toHaveText([/S02E01/, /S02E02/])
})

test('watched marks: a finished episode reads Watched, a part-played one its time left @library', async ({
  paired,
}) => {
  const { page: a } = paired
  await open(a)
  await recent(a).getByRole('button', { name: 'StreamIQ Test Series' }).click()
  const episodes = a.getByRole('tabpanel').getByRole('listitem')
  const [first, second] = [episodes.nth(0), episodes.nth(1)]
  // Arrange over the tunnel: E1 to its end, E2 part-played.
  await first.getByRole('button').first().click()
  await expect.poll(() => videoTime(a), { timeout: 30_000 }).toBeGreaterThan(0)
  await a
    .locator('video')
    .evaluate((v: HTMLVideoElement) => (v.currentTime = v.duration - 0.5))
  // Cancel the next episode's countdown: inline playback stops, the
  // hero card is back.
  await a.getByRole('button', { name: 'Cancel' }).click()
  await expect(a.locator('button.hero')).toBeVisible()
  await second.getByRole('button').first().click()
  await expect.poll(() => videoTime(a), { timeout: 30_000 }).toBeGreaterThan(2)
  await exitInline(a)

  await expect(first.getByText('Watched', { exact: true })).toBeVisible()
  await expect(first.getByRole('progressbar')).toHaveCount(0)
  await expect(second.getByText(/ left$/)).toBeVisible()
  await expect(
    second.getByRole('progressbar', { name: / watched$/ }),
  ).toBeVisible()
})

test('left in the last 10 %: Next episode and Back leave it watched, the series page and Next up go on after it; seeking back is in progress again (#1185) @library', async ({
  paired,
}) => {
  const { page: a } = paired
  await open(a)
  await recent(a).getByRole('button', { name: 'StreamIQ Test Series' }).click()
  const hero = a.locator('button.hero')
  const tabs = a.getByRole('tablist', { name: 'Seasons' })
  const rows = a.getByRole('tabpanel').getByRole('listitem')
  const watched = (row: number) =>
    expect(rows.nth(row).getByText('Watched', { exact: true })).toBeVisible()
  /** Pauses the 10 s episode and seeks to `sec`. */
  const seek = async (sec: number) => {
    await expect
      .poll(() => videoTime(a), { timeout: 30_000 })
      .toBeGreaterThan(1)
    await a.locator('video').evaluate((v: HTMLVideoElement, s) => {
      v.pause()
      v.currentTime = s
    }, sec)
    await expect.poll(() => videoTime(a)).toBeCloseTo(sec, 0)
  }
  // Started mid-series, at S1E2; S1E1 stays unwatched.
  await expect(hero).toHaveText('Play · S1 · E1')
  await rows.nth(1).getByRole('button').first().click()
  await seek(9.3)
  const s1e2 = a.url()
  await a.getByRole('button', { name: 'Next episode' }).click()
  await expect(a).not.toHaveURL(s1e2)
  await seek(9.3)
  await exitInline(a)
  await expect(hero).toHaveText('Play · S2 · E2')
  await tabs.getByRole('tab', { name: 'Season 1' }).click()
  await watched(1)
  await tabs.getByRole('tab', { name: 'Season 2' }).click()
  await watched(0)

  await open(a)
  const next = a.locator('section.shelf', {
    has: a.getByRole('heading', { name: 'Next up' }),
  })
  await expect(next.getByRole('button')).toHaveText([/StreamIQ Test Series/])
  await expect(a.locator('.spot')).toHaveCount(0)
  await next.getByRole('button').click()
  await seek(9.3)
  await seek(3)
  await exitInline(a)
  await expect(hero).toHaveText('Resume · S2 · E2')
  await expect(rows.nth(1).getByText(/ left$/)).toBeVisible()
})

test('mark as unwatched: from Continue watching (spot and card), a title page and an episode row, at once; the watch history keeps its views (#1176) @library', async ({
  paired,
}) => {
  const { page: a } = paired
  await keepPcs(a) // viaTunnel
  await a.reload()
  await open(a)
  const { Items } = JSON.parse(
    (
      await viaTunnel(
        a,
        '/Items?searchTerm=streamiq%20e2e&recursive=true&includeItemTypes=Movie',
      )
    ).body,
  ) as { Items: { Id: string; Name: string }[] }
  const id = (name: string) =>
    must(
      Items.find((i) => i.Name === name),
      name,
    ).Id
  const [clip, mp2] = ['streamiq e2e clip', 'streamiq e2e mp2 default']
  // Arrange: both in progress (two Continue watching items), a view of the clip.
  for (const name of [clip, mp2])
    expect(
      (
        await viaTunnel(a, `/UserItems/${id(name)}/UserData`, {
          PlaybackPositionTicks: 20_000_000,
          LastPlayedDate: new Date().toISOString(),
        })
      ).status,
    ).toBe(200)
  expect(
    (await viaTunnel(a, '/streamiq/views', { itemId: id(clip) })).status,
  ).toBe(204)
  await a.reload()
  const unwatch = { name: 'Mark as unwatched' }
  const spot = a.locator('.spot')
  const cards = a.locator('.resume .more li')
  await expect(cards).toHaveCount(1)
  // A long title on a phone: cut off, the button stays on the screen.
  await a.setViewportSize({ width: 390, height: 844 })
  await cards
    .locator('b')
    .evaluate((e) => (e.textContent = 'An overly long title '.repeat(8)))
  const button = cards.getByRole('button', unwatch)
  const box = must(await button.boundingBox(), 'button box')
  expect(box.x + box.width).toBeLessThanOrEqual(390)
  await a.setViewportSize({ width: 1280, height: 720 })
  // The card's icon button: the card leaves, the spot stays.
  await cards.getByRole('button', unwatch).click()
  await expect(cards).toHaveCount(0)
  await expect(spot).toBeVisible()
  // The spot's: Continue watching is empty.
  await spot.getByRole('button', unwatch).click()
  await expect(spot).toHaveCount(0)
  await a.reload()
  await expect(movies(a)).toBeVisible()
  await expect(spot).toHaveCount(0)
  const views = JSON.parse((await viaTunnel(a, '/streamiq/views')).body) as {
    itemId: string
  }[]
  expect(views.map((v) => v.itemId)).toContain(id(clip))

  // A title page, in progress then watched: the action, then Play, no reload.
  const hero = a.locator('button.hero')
  const action = a.getByRole('button', unwatch)
  for (const watched of [false, true]) {
    const data = watched
      ? { Played: true }
      : { PlaybackPositionTicks: 20_000_000 }
    expect(
      (await viaTunnel(a, `/UserItems/${id(mp2)}/UserData`, data)).status,
    ).toBe(200)
    await a.reload()
    if (!watched) await recent(a).getByRole('button', { name: mp2 }).click()
    await expect(hero).toHaveText(watched ? 'Play' : 'Resume')
    await action.click()
    await expect(action).toHaveCount(0)
    await expect(hero).toHaveText('Play')
  }

  // A watched episode, on its series page's row: focus stays in the row (D-pad).
  const { Items: episodes } = JSON.parse(
    (await viaTunnel(a, '/Items?recursive=true&includeItemTypes=Episode')).body,
  ) as { Items: { Id: string; Name: string }[] }
  const e2 = must(
    episodes.find((e) => e.Name.includes('S01E02')),
    'S01E02',
  )
  expect(
    (await viaTunnel(a, `/UserItems/${e2.Id}/UserData`, { Played: true }))
      .status,
  ).toBe(200)
  await open(a)
  await recent(a).getByRole('button', { name: 'StreamIQ Test Series' }).click()
  const row = a.getByRole('tabpanel').getByRole('listitem').nth(1)
  await expect(row.getByText('Watched', { exact: true })).toBeVisible()
  await expect(action).toHaveCount(1) // the unwatched episodes have none
  await action.focus()
  await a.keyboard.press('Enter')
  await expect(action).toHaveCount(0)
  await expect(row.getByText('Watched', { exact: true })).toHaveCount(0)
  await expect(row.getByRole('button').first()).toBeFocused()
})

test('mark as watched: from a title page, an episode row (by D-pad) and Continue watching (spot and card), at once; Next up goes on after it, no view recorded (#1186) @library', async ({
  paired,
}) => {
  const { page: a } = paired
  await keepPcs(a) // viaTunnel
  await a.reload()
  await open(a)
  const watched = { name: 'Mark as watched' }
  const unwatched = { name: 'Mark as unwatched' }
  const { Items } = JSON.parse(
    (
      await viaTunnel(
        a,
        '/Items?recursive=true&includeItemTypes=Movie,Episode&sortBy=ParentIndexNumber,IndexNumber',
      )
    ).body,
  ) as { Items: { Id: string; Name: string; Type: string }[] }
  const id = (name: string) =>
    must(
      Items.find((i) => i.Name.includes(name)),
      name,
    ).Id

  // A title page not started yet: only watched, and back.
  await recent(a).getByRole('button', { name: 'streamiq e2e clip' }).click()
  await expect(a.locator('button.hero')).toHaveText('Play')
  await expect(a.getByRole('button', unwatched)).toHaveCount(0)
  await a.getByRole('button', watched).focus()
  await a.keyboard.press('Enter')
  await expect(a.getByRole('button', unwatched)).toBeVisible()
  await expect(a.getByRole('button', watched)).toHaveCount(0)
  await expect(a.getByRole('button', { name: 'Favorite' })).toBeFocused()

  // S1E2's row, reached with the arrow keys; S1E1 stays unwatched.
  await open(a)
  await recent(a).getByRole('button', { name: 'StreamIQ Test Series' }).click()
  const row = a.getByRole('tabpanel').getByRole('listitem').nth(1)
  await row.getByRole('button').first().focus()
  await a.keyboard.press('ArrowRight')
  await expect(row.getByRole('button', watched)).toBeFocused()
  await a.keyboard.press('Enter')
  await expect(row.getByText('Watched', { exact: true })).toBeVisible()
  await expect(row.getByRole('button', watched)).toHaveCount(0)
  await expect(row.getByRole('button', unwatched)).toBeVisible()
  await expect(row.getByRole('button').first()).toBeFocused()
  await expect(a.locator('button.hero')).toHaveText('Play · S2 · E1')

  // Continue watching: S2E1 (the spot) and a movie (the card), both in progress.
  for (const [name, at] of [
    ['streamiq e2e mp2 default', '2026-01-01T00:00:00Z'],
    ['S02E01', new Date().toISOString()],
  ])
    expect(
      (
        await viaTunnel(a, `/UserItems/${id(name)}/UserData`, {
          PlaybackPositionTicks: 20_000_000,
          LastPlayedDate: at,
        })
      ).status,
    ).toBe(200)
  // S2E1's row on a phone: its two buttons side by side.
  await a.reload()
  await expect(a.locator('button.hero')).toHaveText('Resume · S2 · E1')
  await a.setViewportSize({ width: 390, height: 844 })
  const started = a.getByRole('tabpanel').getByRole('listitem').first()
  const [left, right] = await Promise.all(
    [watched, unwatched].map((b) =>
      started.getByRole('button', b).boundingBox(),
    ),
  )
  expect(must(left, 'watched box').y).toBe(must(right, 'unwatched box').y)
  await a.setViewportSize({ width: 1280, height: 720 })
  await open(a)
  const spot = a.locator('.spot')
  const cards = a.locator('.resume .more li')
  await expect(spot.locator('h2')).toHaveText('StreamIQ Test Series')
  await expect(cards).toHaveCount(1)
  await expect(cards.getByRole('button', unwatched)).toBeVisible() // in progress: both
  await a.setViewportSize({ width: 390, height: 844 })
  const box = must(
    await cards.getByRole('button', unwatched).boundingBox(),
    'button box',
  )
  expect(box.x + box.width).toBeLessThanOrEqual(390)
  await a.setViewportSize({ width: 1280, height: 720 })
  await cards.getByRole('button', watched).click()
  await expect(cards).toHaveCount(0)
  await expect(spot).toBeVisible()
  await spot.getByRole('button', watched).click()
  await expect(spot).toHaveCount(0)
  // Next up, no reload: the episode after the marked one.
  const next = a.locator('section.shelf', {
    has: a.getByRole('heading', { name: 'Next up' }),
  })
  await expect(next.getByRole('button')).toHaveText([/StreamIQ Test Series/])
  await next.getByRole('button').click()
  await expect(a).toHaveURL(new RegExp(`\\?play=${id('S02E02')}`))
  const views = JSON.parse((await viaTunnel(a, '/streamiq/views')).body) as {
    itemId: string
  }[]
  for (const name of ['streamiq e2e clip', 'S01E02', 'S02E01', 'mp2 default'])
    expect(views.map((v) => v.itemId)).not.toContain(id(name))
})

test('inline playback: in the hero box, Back leaves the page, exit stops and stays (#925); an episode from Continue watching plays on its series page, also on a phone @library', async ({
  paired,
}) => {
  const { page: a } = paired
  const id = await open(a)
  await recent(a).getByRole('button', { name: 'StreamIQ Test Series' }).click()
  const tabs = a.getByRole('tablist', { name: 'Seasons' })
  const selected = tabs.getByRole('tab', { selected: true })
  const hero = a.locator('button.hero')
  const inline = a.locator('.hero-player video')
  await tabs.getByRole('tab', { name: 'Season 2' }).click()
  await a.getByRole('tabpanel').getByRole('button').first().click()
  await expect.poll(() => videoTime(a), { timeout: 30_000 }).toBeGreaterThan(2)
  await expect(a).toHaveURL(/\/i\/[^/]+\?play=/)
  // In the hero's box, the info column beside it, the title row kept.
  const box = must(await a.locator('.hero-player').boundingBox(), 'hero box')
  const video = must(await inline.boundingBox(), 'inline video box')
  expect(video.y + video.height).toBeLessThanOrEqual(box.y + box.height + 1)
  // The name only in the title row; the overlay: the episode's line, no
  // Back button or badge (the title row's Back and the shell's badge).
  await expect(a.locator('.title-info')).toBeVisible()
  const overlay = a.locator('.player')
  await expect(overlay.getByRole('heading')).toBeHidden()
  await expect(overlay.locator('.now p')).toHaveText(/^S2 · E1 /)
  await expect(
    overlay.getByRole('button', { name: 'Back', exact: true }),
  ).toHaveCount(0)
  await expect(overlay.locator('.badge')).toBeHidden()
  // Focus on the page: Space, ↓ and Escape stay the page's (not
  // prevented, playback goes on, focus stays); K is still the player's.
  await a.evaluate(() => {
    ;(document.activeElement as HTMLElement).blur()
    const w = window as unknown as { prevented: boolean[] }
    w.prevented = []
    window.addEventListener('keydown', (e) =>
      w.prevented.push(e.defaultPrevented),
    )
  })
  for (const key of ['Space', 'ArrowDown', 'Escape', 'k'])
    await a.keyboard.press(key)
  expect(
    await a.evaluate(
      () => (window as unknown as { prevented: boolean[] }).prevented,
    ),
  ).toEqual([false, false, false, true])
  expect(await a.evaluate(() => document.activeElement === document.body)).toBe(
    true,
  )
  await expect(hero).toBeHidden()
  await expect
    .poll(() => inline.evaluate((v: HTMLVideoElement) => v.paused))
    .toBe(true)
  // Fullscreen (F from the page, focus still on the body): Space is the
  // player's again.
  await a.keyboard.press('f')
  await expect
    .poll(() => a.evaluate(() => !!document.fullscreenElement))
    .toBe(true)
  await a.keyboard.press('Space')
  await expect
    .poll(() => inline.evaluate((v: HTMLVideoElement) => v.paused))
    .toBe(false)
  await a.evaluate(() => document.exitFullscreen())
  await expect.poll(() => videoTime(a), { timeout: 30_000 }).toBeGreaterThan(3)
  await expect(
    a.getByRole('heading', { level: 1, name: 'StreamIQ Test Series' }),
  ).toBeVisible()
  // Play added no history step: one Back leaves the page.
  await a.goBack()
  await expect(a).toHaveURL(appUrl(`/g/${id}`))
  // Play again, then the player's exit: stops, stays on the page.
  await a.goForward()
  await expect(a).toHaveURL(/\/i\/[^/]+\?play=/)
  await expect.poll(() => videoTime(a), { timeout: 30_000 }).toBeGreaterThan(0)
  await exitInline(a)
  await expect(hero).toBeVisible()
  await expect(inline).toHaveCount(0)
  await expect(a).toHaveURL(/\/i\/[^/?]+$/)
  await a.goBack() // still one step: leaves it
  await expect(a).toHaveURL(appUrl(`/g/${id}`))

  // A phone: Continue watching's Resume → the series page playing that
  // episode on its season's tab; a reload keeps it playing; Back → home.
  await a.setViewportSize({ width: 400, height: 800 })
  await a.reload()
  await expect(a.locator('.spot h2')).toHaveText('StreamIQ Test Series')
  await a.locator('.spot').getByRole('button', { name: 'Resume' }).click()
  await expect(a).toHaveURL(/\/i\/[^/]+\?play=/)
  await expect(selected).toHaveText('Season 2')
  await expect(inline).toBeVisible()
  await expect(a.locator('.now p', { hasText: 'S2 · E1' })).toBeVisible()
  await a.reload()
  await expect.poll(() => videoTime(a), { timeout: 30_000 }).toBeGreaterThan(0)
  await expect(selected).toHaveText('Season 2')
  await a.goBack()
  await expect(a).toHaveURL(appUrl(`/g/${id}`))
})

test('browsing sends no speed test burst @library', async ({ paired }) => {
  const { page } = paired
  await countBursts(page)
  await page.reload()
  await open(page)
  await movies(page).click()
  await page.getByRole('button', { name: 'streamiq e2e clip' }).click()
  await expect(
    page.getByRole('button', { name: /^(Play|Resume)$/ }),
  ).toBeVisible()
  expect(await bursts(page)).toBe(0)
})

test('next up: the next unstarted episode, right after Continue watching; an in-progress one stays out; a tile plays it (#998) @library', async ({
  paired,
}) => {
  const { page: a } = paired
  const row = a.locator('section.shelf', {
    has: a.getByRole('heading', { name: 'Next up' }),
  })
  await keepPcs(a) // viaTunnel
  await a.reload()
  await open(a)
  await expect(row).toHaveCount(0) // nothing watched yet
  const { Items } = JSON.parse(
    (
      await viaTunnel(
        a,
        '/Items?recursive=true&includeItemTypes=Episode&sortBy=ParentIndexNumber,IndexNumber',
      )
    ).body,
  ) as { Items: { Id: string }[] }
  const e2 = Items[1]
  const save = async (id: string, data: object) =>
    expect((await viaTunnel(a, `/UserItems/${id}/UserData`, data)).status).toBe(
      200,
    )
  // E1 played to its end in the player (the end's save is what NextUp reads).
  await recent(a).getByRole('button', { name: 'StreamIQ Test Series' }).click()
  await a
    .getByRole('tabpanel')
    .getByRole('listitem')
    .first()
    .getByRole('button')
    .first()
    .click()
  await expect.poll(() => videoTime(a), { timeout: 30_000 }).toBeGreaterThan(0)
  await a
    .locator('video')
    .evaluate((v: HTMLVideoElement) => (v.currentTime = v.duration - 0.5))
  await a.getByRole('button', { name: 'Cancel' }).click() // the next episode's countdown
  await expect(a.locator('button.hero')).toBeVisible()
  await open(a)
  await expect(row.getByRole('button')).toHaveText([/StreamIQ Test Series/])
  // E2 part-played: Continue watching's, not Next up's.
  await save(e2.Id, { PlaybackPositionTicks: 20_000_000 })
  await a.reload()
  await expect(a.locator('.spot h2')).toHaveText('StreamIQ Test Series')
  await expect(row).toHaveCount(0)
  // E2 not started: Next up, the first row after Continue watching.
  await save(e2.Id, { PlaybackPositionTicks: 0 })
  await a.reload()
  await expect(row.getByRole('button')).toHaveText([/StreamIQ Test Series/])
  await expect(a.locator('section.shelf h2').first()).toHaveText('Next up')
  await row.getByRole('button').click()
  await expect(a).toHaveURL(new RegExp(`\\?play=${e2.Id}`))
  // Its only watched episode marked unwatched: nothing watched, no Next up.
  await open(a)
  await recent(a).getByRole('button', { name: 'StreamIQ Test Series' }).click()
  const unwatch = a.getByRole('button', { name: 'Mark as unwatched' })
  await unwatch.click()
  await expect(unwatch).toHaveCount(0)
  await a.reload()
  await open(a)
  await expect(recent(a)).toBeVisible()
  await expect(row).toHaveCount(0)
  const { Items: stale } = JSON.parse(
    (await viaTunnel(a, '/Shows/NextUp?enableResumable=false')).body,
  ) as { Items: unknown[] }
  expect(stale).toHaveLength(1) // Jellyfin still offers it: the home left it out
})

test('favorites: the heart on a movie and a series page, the Favorites shelf before Recently added (#1001) @library', async ({
  paired,
}) => {
  const { page } = paired
  const heart = page.getByRole('button', { name: 'Favorite' })
  const shelf = page.locator('section.shelf', {
    has: page.getByRole('heading', { name: 'Favorites' }),
  })
  const home = async () => {
    await page.goBack()
    await expect(recent(page)).toBeVisible()
  }
  await open(page)
  await expect(shelf).toHaveCount(0) // none yet: hidden
  for (const name of ['streamiq e2e clip', 'StreamIQ Test Series']) {
    await recent(page).getByRole('button', { name }).click()
    await expect(heart).toHaveAttribute('aria-pressed', 'false')
    await heart.click()
    await expect(heart).toHaveAttribute('aria-pressed', 'true')
    await home()
  }
  await expect(shelf.getByRole('button')).toHaveText([
    /streamiq e2e clip/,
    /StreamIQ Test Series/,
  ])
  await expect(page.locator('section.shelf h2').first()).toHaveText('Favorites')
  // Saved in Jellyfin: still pressed after a reload; un-favoriting takes it off the shelf.
  await shelf.getByRole('button', { name: 'streamiq e2e clip' }).click()
  await expect(heart).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(heart).toHaveAttribute('aria-pressed', 'true')
  await heart.click()
  await expect(heart).toHaveAttribute('aria-pressed', 'false')
  await home()
  await expect(shelf.getByRole('button')).toHaveText([/StreamIQ Test Series/])
})

test('favorites: TV mode reaches the heart with the D-pad; first focus stays on the hero (#1001), OK keeps it on the heart (#1160) @library', async ({
  paired,
}) => {
  const { page } = paired
  await keepPcs(page) // viaTunnel
  await page.goto(appUrl('/settings'))
  await openCategory(page, 'Display')
  await page.getByLabel('TV mode').check()
  await open(page)
  await recent(page).getByRole('button', { name: 'streamiq e2e clip' }).click()
  await expect(page.locator('button.hero')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  const heart = page.getByRole('button', { name: 'Favorite' })
  await expect(heart).toBeFocused()
  // Watched meanwhile elsewhere: its mark flips once the item refetch after the
  // save is on the page, the moment the heart could lose focus.
  const id = must(page.url().match(/\/i\/([^/?]+)/), 'item id in the URL')[1]
  const played = { Played: true }
  const r = await viaTunnel(page, `/UserItems/${id}/UserData`, played)
  expect(r.status).toBe(200)
  await page.keyboard.press('Enter')
  await expect(heart).toHaveAttribute('aria-pressed', 'true')
  await expect(
    page.getByRole('button', { name: 'Mark as unwatched' }),
  ).toBeVisible()
  await expect(heart).toBeFocused()
})

test('tags: chips on a movie, a series and an episode page; the Tags button opens add with a suggestion and remove; TV mode shows them without controls (#1038) @library', async ({
  paired,
}) => {
  const { page } = paired
  const chips = page.getByRole('list', { name: 'Tags' }).getByRole('listitem')
  const field = page.getByRole('combobox', { name: 'Add a tag' })
  const toggle = page.getByRole('button', { name: 'Tags', exact: true })
  const add = async (t: string) => {
    if (!(await field.isVisible())) await toggle.click()
    await field.fill(t)
    await page.getByRole('button', { name: 'Add', exact: true }).click()
  }
  await open(page)
  await recent(page).getByRole('button', { name: 'streamiq e2e clip' }).click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(field).toHaveCount(0) // closed until the button opens it
  await expect(chips).toHaveCount(0)
  await add(' funny ')
  await add('Cozy')
  await expect(chips).toHaveText(['Cozy×', 'funny×']) // by name
  await page.getByRole('button', { name: 'Remove tag Cozy' }).click()
  await expect(chips).toHaveText(['funny×'])
  await toggle.click() // closed again: chips without ×
  await expect(field).toHaveCount(0)
  await expect(chips).toHaveText(['funny'])
  await page.goBack()
  await recent(page)
    .getByRole('button', { name: 'StreamIQ Test Series' })
    .click()
  // The gateway's tags are the suggestions; a differently cased one keeps their spelling.
  await toggle.click()
  await expect(
    page.locator('#tag-suggestions option[value="funny"]'),
  ).toHaveCount(1)
  await add('FUNNY')
  await expect(chips).toHaveText(['funny×'])
  // An episode's own page (a deep link: a click plays it on its series' page).
  await page.locator('.episode').first().click()
  await expect(page).toHaveURL(/\?play=/)
  const ep = new URL(page.url()).searchParams.get('play')
  await page.goto(page.url().replace(/\/i\/[^?]+.*$/, `/i/${ep}`))
  await add('scary')
  await expect(chips).toHaveText(['scary×'])
  await page.reload()
  await expect(chips).toHaveText(['scary'])

  await page.goto(appUrl('/settings'))
  await openCategory(page, 'Display')
  await page.getByLabel('TV mode').check()
  await open(page)
  await recent(page).getByRole('button', { name: 'streamiq e2e clip' }).click()
  await expect(chips).toHaveText(['funny'])
  await expect(toggle).toHaveCount(0)
  await expect(field).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Remove tag/ })).toHaveCount(0)
})

test('tag filter: no tags, no button; ?tag= lists its movie, series and episode (an item Jellyfin lacks left out, its tags kept for the gateway to judge: #1056) in place of the shelves and survives Back; clearing brings them back; the D-pad in TV mode (#1039) @library', async ({
  paired,
}) => {
  const { page } = paired
  await keepPcs(page) // viaTunnel
  await page.reload()
  await open(page)
  const toggle = page.getByRole('button', { name: 'Tags', exact: true })
  const chip = page.getByRole('list', { name: 'Tags' }).getByRole('button')
  const results = page.getByRole('list', { name: 'Tagged e2e-fun' })
  await expect(page.getByRole('button', { name: 'Search' })).toBeVisible()
  await expect(toggle).toHaveCount(0)

  type Found = { Items: { Id: string }[] }
  const get = async (url: string) =>
    (JSON.parse((await viaTunnel(page, url)).body) as Found).Items
  const [clip] = await get(
    '/Items?searchTerm=streamiq%20e2e%20clip&recursive=true&includeItemTypes=Movie',
  )
  const [series] = await get(
    '/Items?searchTerm=StreamIQ%20Test%20Series&recursive=true&includeItemTypes=Series',
  )
  const [ep] = await get(`/Shows/${must(series, 'series').Id}/Episodes`)
  const gone = 'f'.repeat(32) // an id Jellyfin doesn't have
  const tag = async (id: string, tags: string[]) =>
    expect(
      (await viaTunnel(page, `/streamiq/tags/${id}`, { tags }, 'PUT')).status,
    ).toBe(204)
  for (const id of [must(clip, 'clip').Id, series.Id, must(ep, 'ep').Id])
    await tag(id, ['e2e-fun'])
  await tag(gone, ['e2e-fun', 'e2e-gone'])
  await page.reload() // the tags are cached

  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await toggle.click()
  await expect(chip).toHaveText(['e2e-fun', 'e2e-gone'])
  const fun = chip.filter({ hasText: 'e2e-fun' })
  await fun.click()
  await expect(page).toHaveURL(/\?tag=e2e-fun$/)
  await expect(fun).toHaveAttribute('aria-pressed', 'true')
  await expect(recent(page)).toBeHidden()
  await expect(results.getByRole('button')).toHaveText([
    /^streamiq e2e clip/,
    /^StreamIQ Test Series/,
    /StreamIQ Test Series · S1E1$/,
  ])
  await results.getByRole('button').nth(2).click()
  await expect(page).toHaveURL(/\/i\/[^/?]+\?play=/)
  await page.goBack()
  await expect(results.getByRole('button')).toHaveCount(3)
  // Jellyfin's answer left the item out (twice by now); its tags stay (the gateway removes them after 7 days gone).
  const kept = JSON.parse((await viaTunnel(page, '/streamiq/tags')).body) as {
    itemIds: string[]
  }[]
  expect(kept.flatMap((t) => t.itemIds)).toContain(gone)
  await expect(chip).toHaveText(['e2e-fun', 'e2e-gone'])
  await fun.click() // the picked one clears it
  await expect(recent(page)).toBeVisible()
  await expect(page).not.toHaveURL(/\?tag=/)
  await fun.click()
  await toggle.click() // closing drops it too
  await expect(chip).toBeHidden()
  await expect(recent(page)).toBeVisible()
  await expect(page).not.toHaveURL(/\?tag=/)

  await page.goto(appUrl('/settings'))
  await openCategory(page, 'Display')
  await page.getByLabel('TV mode').check()
  await open(page)
  await page.getByRole('button', { name: 'Search' }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(toggle).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(fun).toBeFocused() // the opened list takes it
  await page.keyboard.press('Enter')
  await expect(results.getByRole('button')).toHaveCount(3)
  await page.keyboard.press('ArrowDown')
  await expect(results.getByRole('button').first()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(
    page.getByRole('heading', { level: 1, name: 'streamiq e2e clip' }),
  ).toBeVisible()
  await page.goBack()
  await expect(results.getByRole('button').first()).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(fun).toBeFocused()
})

test('search: in TV mode Back from a result puts the D-pad on the first result @library', async ({
  paired,
}) => {
  const { page } = paired
  await page.goto(appUrl('/settings'))
  await openCategory(page, 'Display')
  await page.getByLabel('TV mode').check()
  await open(page)
  await expect(page.getByRole('searchbox')).toBeHidden()
  await page.getByRole('button', { name: 'Search' }).click()
  await page.getByRole('searchbox', { name: 'Search' }).fill('Test Series')
  const shows = page.getByRole('list', { name: 'Shows' })
  await shows.getByRole('button', { name: /^StreamIQ Test Series/ }).click()
  await expect(page.getByRole('tablist', { name: 'Seasons' })).toBeVisible()
  await page.goBack()
  const first = shows.getByRole('button').first()
  await expect(first).toBeFocused()
  await page.keyboard.press('ArrowUp') // the section's heading, then the field
  await expect(page.locator('summary', { hasText: 'Shows' })).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(page.getByRole('searchbox', { name: 'Search' })).toBeFocused()
})

test('watch history: 10 s really played is one entry per playback, under 10 s none, a replay within 3 h none (#1023), the resume save keeps its 60 s; TV mode starts on the newest (#1012); the item page counts them (#1013) @library', async ({
  paired,
}) => {
  const { page: a } = paired
  await a.evaluate(() => {
    localStorage.setItem('streamiq.watchMin', '60') // the default: no resume save under 60 s
    const w = window as unknown as { saves: string[] }
    w.saves = []
    const make = RTCPeerConnection.prototype.createDataChannel
    RTCPeerConnection.prototype.createDataChannel = function (l, o) {
      if (l.endsWith('/UserData')) w.saves.push(l)
      return make.call(this, l, o)
    }
  })
  await open(a)
  const history = () => a.getByRole('button', { name: 'Watch history' }).click()
  await history()
  await expect(a.getByText('Nothing watched here yet.')).toBeVisible()
  await a.goBack()
  await recent(a).getByRole('button', { name: 'streamiq e2e clip' }).click()
  await play(a, 4)
  await expect(a.getByRole('button', { name: /^(Play|Resume)$/ })).toBeVisible()
  await expect(a.getByText(/^Watched (once|\d+ times)$/)).toHaveCount(0)
  await play(a, 12)
  await expect(a.getByText('Watched once')).toBeVisible()
  // Left and played again within 3 h: the same watch.
  await play(a, 12)
  expect(
    await a.evaluate(() => (window as unknown as { saves: string[] }).saves),
  ).toEqual([])
  await a.reload()
  await expect(a.getByText('Watched once')).toBeVisible()
  await a.goBack()
  await history()
  const entries = a.getByRole('list', { name: 'Watch history' })
  await expect(entries.getByRole('button')).toHaveCount(1)
  await expect(entries.getByRole('button').first()).toContainText(
    'streamiq e2e clip',
  )
  await entries.getByRole('button').first().click()
  await expect(a.getByRole('button', { name: /^(Play|Resume)$/ })).toBeVisible()

  await a.goto(appUrl('/settings'))
  await openCategory(a, 'Display')
  await a.getByLabel('TV mode').check()
  await open(a)
  await history()
  await expect(entries.getByRole('button').first()).toBeFocused()
})

test('wishes: wish from an empty search or the field, the admin answers (note, done, reopen, delete) and sees the open count; a member sees no controls nor count, withdraws an own open wish and reads the answer on Home until dismissed; TV mode read-only (#1135) @library', async ({
  paired,
}) => {
  const { page, user: A } = paired
  await open(page)
  const button = page.getByRole('button', { name: /^Wishes/ })
  const list = page.getByRole('region', { name: 'Wishes' })
  const row = (text: string) => list.getByRole('listitem', { name: text })
  const field = page.getByRole('textbox', { name: 'Wish for a title' })
  await expect(button).toHaveAccessibleName('Wishes')

  await page.getByRole('button', { name: 'Search' }).click()
  await page.getByRole('searchbox', { name: 'Search' }).fill('zz no such title')
  await page
    .getByRole('button', { name: 'Wish for “zz no such title”' })
    .click()
  await expect(page).toHaveURL(/\?wishes/)
  await expect(row('zz no such title')).toContainText('Open')
  await expect(row('zz no such title')).toContainText(A.email) // the requester's name
  await expect(button).toHaveAccessibleName('Wishes, 1 open')
  await field.fill('E2E Second Wish')
  await field.press('Enter')
  await expect(field).toHaveValue('')
  await expect(button).toHaveAccessibleName('Wishes, 2 open')

  const first = row('zz no such title')
  await first.getByRole('textbox', { name: /^Note on/ }).fill('next week')
  await first.getByRole('button', { name: 'Done' }).click()
  await expect(first).toContainText('next week')
  await expect(button).toHaveAccessibleName('Wishes, 1 open')
  await expect(list.getByRole('listitem').first()).toHaveAccessibleName(
    'E2E Second Wish', // open ones first
  )
  await first.getByRole('button', { name: 'Reopen' }).click()
  await expect(first).not.toContainText('next week')
  await first.getByRole('button', { name: 'Delete' }).click()
  await expect(first).toHaveCount(0)
  await row('E2E Second Wish').getByRole('button', { name: 'Decline' }).click()
  await expect(button).toHaveAccessibleName('Wishes')
  await button.click() // closes the view
  await expect(page).not.toHaveURL(/\?wishes/)
  const news = page.getByRole('list', { name: 'Answered wishes' })
  await expect(news).toContainText('“E2E Second Wish” is declined')

  await test.step('a member: no controls nor count, withdraws an own open wish, dismisses the Home line', async () => {
    await button.click()
    await field.fill('E2E Member Wish')
    await field.press('Enter')
    await expect(row('E2E Member Wish')).toBeVisible()
    const B = await signUp(uniqueEmail('wishes-b'))
    await join(A, B)
    const role = (u: typeof A, r: string) =>
      A.api(`/members/${u.userId}/role`, {
        method: 'PUT',
        body: JSON.stringify({ role: r }),
      })
    await role(B, 'admin')
    await role(A, 'member')
    await page.reload() // a new tunnel: the gateway learns the role from the broker
    await expect(row('E2E Member Wish')).toBeVisible()
    await expect(button).toHaveAccessibleName('Wishes')
    await expect(row('E2E Second Wish').getByRole('button')).toHaveCount(0)
    await expect(
      list.getByRole('button', { name: /^(Done|Decline|Delete)$/ }),
    ).toHaveCount(0)
    await row('E2E Member Wish')
      .getByRole('button', { name: 'Withdraw' })
      .click()
    await expect(row('E2E Member Wish')).toHaveCount(0)
    await button.click()
    await news.getByRole('button', { name: 'Dismiss' }).click()
    await expect(news).toHaveCount(0)
    await page.reload()
    await expect(movies(page)).toBeVisible()
    await expect(news).toHaveCount(0) // kept in this browser
  })

  await page.goto(appUrl('/settings'))
  await openCategory(page, 'Display')
  await page.getByLabel('TV mode').check()
  await open(page)
  await button.click()
  await expect(row('E2E Second Wish')).toBeVisible()
  await expect(field).toHaveCount(0)
  await expect(list.getByRole('button')).toHaveCount(0)
})

test('German (#1141): Home, a title page and the Photos tab @library', async ({
  paired,
}) => {
  const { page } = paired
  await keepPcs(page) // viaTunnel
  await page.reload()
  await open(page)
  // A part-played movie is Home's spot; the fixtures have no year, so its meta
  // names the item type.
  const { Items } = JSON.parse(
    (
      await viaTunnel(
        page,
        '/Items?searchTerm=streamiq%20e2e%20clip&recursive=true&includeItemTypes=Movie',
      )
    ).body,
  ) as { Items: { Id: string }[] }
  const r = await viaTunnel(page, `/UserItems/${Items[0].Id}/UserData`, {
    PlaybackPositionTicks: 20_000_000,
  })
  expect(r.status).toBe(200)
  await page.evaluate(() =>
    localStorage.setItem('streamiq.settings.language', 'de'),
  )
  await page.reload()
  await expect(page.locator('.spot-meta')).toHaveText(/^Film · /)
  await expect(
    page.getByRole('button', { name: 'Als gesehen markieren' }),
  ).toBeVisible()
  await expect(
    page.getByRole('heading', { name: 'Neu hinzugefügt' }),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'Suchen' })).toBeVisible()
  await page.getByRole('button', { name: 'StreamIQ Test Series' }).click()
  await expect(page.getByRole('tablist', { name: 'Staffeln' })).toBeVisible()
  await expect(
    page.getByRole('button', { name: /^Abspielen · S1 · E1/ }),
  ).toBeVisible()
  await page
    .getByRole('navigation', { name: 'Hauptmenü' })
    .getByRole('link', { name: 'Fotos' })
    .click()
  await expect(page.locator('.titlerow-title')).toHaveText('Fotos')
})
