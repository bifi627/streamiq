// Diagnostics, on a paired browser with its own gateway
// (fixtures.ts `paired`): the dock on the library (bar, request table + log,
// stays open), the /diagnostics report with its probe and connection test (direct
// with its line in the gateway's history, forced relay), Untrusted network (the Settings
// switch; no TLS 443 relay fails, never direct), the dock's Force relay over
// a real library tunnel with the badge, the dock's once-a-second pacing and its instant
// toggles, Copy report, Send to gateway (a problem report and its diagnostics line,
// the gateway choice of the page load kept through a switch; then in Activity: a row with its sizes, opened it loads with its Copy and the gateway's
// log lines, which a member's own report answers without; one gone since the list
// fails to open), a never-paired browser's report. The panel flag is
// arranged in localStorage (its Settings toggle is shell.spec's); the tunnel
// report's edge cases are gateway/internal/sessions and history.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import {
  appUrl,
  dropProblemReport,
  fakePin,
  join,
  newPage,
  openActivity,
  openDock,
  openLibrary,
  historyTunnels,
  pair,
  problemReports,
  signedInPage,
  signIn,
  signUp,
  uniqueEmail,
} from './helpers.ts'

const report = (p: Page) =>
  p.locator('pre', { hasText: 'StreamIQ diagnostics' })

/** /diagnostics' Test connection: waits for its throughput line and its line in
 * the gateway's tunnel history (stateDir); the line. */
async function testConnection(page: Page, stateDir: string) {
  const diagnostics = () =>
    historyTunnels(stateDir).filter((l) => l.use === 'diagnostics')
  const before = diagnostics().length
  await page.getByRole('button', { name: 'Test connection' }).click()
  await expect(report(page)).toContainText(
    /throughput: [\d.]+ Mbps \(median of 3 ~2 s bursts after a warm-up; Auto caps at [\d.]+ Mbps\)/,
    { timeout: 30_000 },
  )
  // The line: written by the gateway when the browser's socket closed (the
  // broker's bye), with its route and bytes.
  await expect
    .poll(() => diagnostics().length, { timeout: 15_000 })
    .toBe(before + 1)
  const line = diagnostics()[before]
  expect(line, JSON.stringify(line)).toMatchObject({
    endedAt: expect.any(String),
    bytesSent: expect.any(Number),
  })
  return line
}

test('dock (#71, #230): bar, request table + log, stays open, links the report @diagnostics', async ({
  paired,
}) => {
  const { page } = paired
  await page.addInitScript(() => localStorage.setItem('streamiq.debug', '1'))
  await page.reload()
  await openLibrary(page)
  const dock = page.getByRole('complementary', { name: 'Diagnostics' })
  const bar = dock.getByRole('button', { name: /^Diagnostics peer:/ })
  await expect(bar).toContainText('peer: connected / connected')
  await expect(bar.locator('.dock-last')).toHaveText(/\S/) // the last event

  await openDock(page)
  await expect(
    dock.getByRole('row', { name: /opened.*HTTP 200.*\/UserViews/ }).first(), // newest first
  ).toBeVisible()
  await expect(dock.locator('pre.dock-log')).toContainText('pc connected')

  await page.reload() // remembered per device
  await expect(bar).toHaveAttribute('aria-expanded', 'true')
  await dock
    .getByRole('link', { name: 'Client info + connection test' })
    .click()
  await expect(page).toHaveURL(/\/diagnostics$/)
  await expect(report(page)).toBeVisible()
})

type Diag = { event: (s: string) => void }

test('dock pacing (#1049): at most one update a second, the last state of a burst within it @diagnostics', async ({
  paired,
}) => {
  const { page } = paired
  await page.addInitScript(() => localStorage.setItem('streamiq.debug', '1'))
  await page.reload()
  await openLibrary(page)
  await openDock(page)
  const r = await page.evaluate(async () => {
    const diag = (window as unknown as { streamiqDiag: Diag }).streamiqDiag
    const dock = document.querySelector('aside.dock') as Element
    let updates = 0 // a React commit is one MutationObserver call
    const obs = new MutationObserver(() => updates++)
    obs.observe(dock, {
      subtree: true,
      attributes: true,
      characterData: true,
      childList: true,
    })
    const t0 = performance.now()
    for (let i = 1; i <= 300; i++) {
      diag.event(`burst ${i}`)
      await new Promise((r) => setTimeout(r, 10))
    }
    // The dock's pending update runs before a 1 s timer started after the last
    // event, however slow the runner: "within a second" without a wall clock.
    const shown = await new Promise<boolean>((r) =>
      setTimeout(() => {
        const log = dock.querySelector('pre.dock-log')?.textContent ?? ''
        r(log.includes('burst 300'))
      }, 1000),
    )
    obs.disconnect()
    return { updates, ms: performance.now() - t0, shown }
  })
  expect(r.shown).toBe(true)
  expect(r.updates).toBeGreaterThan(1)
  // Updates a second apart at least: a window of ms holds floor(ms / 1000) + 1,
  // and a slow runner only makes ms longer.
  expect(r.updates, JSON.stringify(r)).toBeLessThanOrEqual(
    Math.floor(r.ms / 1000) + 1,
  )
})

/** Clicks el just after a changed(), so the dock's next update waits out its
 * second (diag.ts); el's state and the dock's once the click's microtasks ran,
 * before any timer could. */
const clickAtOnce = (el: Locator) =>
  el.evaluate(async (e) => {
    const diag = (window as unknown as { streamiqDiag: Diag }).streamiqDiag
    diag.event('pace')
    diag.event('pace')
    ;(e as HTMLElement).click()
    for (let i = 0; i < 5; i++) await Promise.resolve()
    return {
      checked: (e as HTMLInputElement).checked,
      expanded: e.getAttribute('aria-expanded'),
      dock: !!document.querySelector('aside.dock'),
    }
  })

test('toggles show at once (#1049): Debug mode, dock open/collapse, Force relay @diagnostics', async ({
  paired,
}) => {
  const { page } = paired
  await page.goto(appUrl('/settings'))
  const panel = page.getByLabel('Debug mode')
  await expect(panel).not.toBeChecked()
  expect(await clickAtOnce(panel)).toMatchObject({ checked: true, dock: true })
  const bar = page.getByRole('button', { name: /^Diagnostics peer:/ })
  expect(await clickAtOnce(bar)).toMatchObject({ expanded: 'true' })
  const relay = page.getByLabel('Force relay (TURN) on next connect')
  expect(await clickAtOnce(relay)).toMatchObject({ checked: true })
  expect(await clickAtOnce(relay)).toMatchObject({ checked: false })
  expect(await clickAtOnce(bar)).toMatchObject({ expanded: 'false' })
  expect(await clickAtOnce(panel)).toMatchObject({
    checked: false,
    dock: false,
  })
})

test('report, direct (#90, #115): probe, throughput, path, history line, no email @diagnostics', async ({
  paired,
}) => {
  const { page, user, gateway } = paired
  await page.goto(appUrl('/diagnostics'))
  await expect(report(page)).toContainText(/codecs: h264 .* L\d/) // the capability probe
  const row = await testConnection(page, gateway.stateDir)
  await expect(report(page)).toContainText('paired: yes')
  await expect(report(page)).toContainText(/path: direct .* RTT \d+ ms/)
  expect(row, JSON.stringify(row)).toMatchObject({
    relay: false,
    failure: null,
  })
  expect(row.bytesSent).toBeGreaterThan(0)
  expect(row.bytesReceived).toBeGreaterThan(0)
  await expect(report(page)).not.toContainText(user.email)
  // Activity hides the test's Diagnostics tunnel until the box is ticked, then remembers it.
  await openActivity(page)
  const diag = page.getByRole('cell', { name: 'Diagnostics', exact: true })
  await expect(page.getByRole('table', { name: 'Tunnels' })).toBeVisible()
  await expect(diag).toHaveCount(0)
  await page.getByLabel('Show management and diagnostics connections').check()
  await expect(diag).toHaveCount(1)
  // The measured throughput, kept with the gateway's history line.
  await expect(
    page.getByRole('row', { name: /Diagnostics .* [\d.,]+\s?[kMG]b/ }),
  ).toBeVisible()
  await page.reload() // remembered in this browser
  await page.locator('summary', { hasText: 'Activity' }).click()
  await expect(diag).toHaveCount(1)
})

test('report, forced relay: relayed (TURN), relay row @diagnostics', async ({
  paired,
}) => {
  const { page, gateway } = paired
  await page.goto(appUrl('/diagnostics'))
  await page.getByLabel('Force relay (TURN)', { exact: true }).check()
  const row = await testConnection(page, gateway.stateDir)
  await expect(report(page)).toContainText(
    // over udp: the e2e coturn is UDP-only; the prod smoke checks `over tls`
    /relay forced: yes[\s\S]*relay: available[\s\S]*path: relayed \(TURN\) over udp/,
  )
  expect(row, JSON.stringify(row)).toMatchObject({ relay: true, failure: null })
})

// The e2e coturn has no TLS: the case where the broker gives no TLS 443 relay.
test('Untrusted network (#1107): the Settings switch stays; without a TLS 443 relay the tunnel fails naming it, never direct @diagnostics', async ({
  paired,
}) => {
  const { page, user } = paired
  const [{ id }] = await user.api<{ id: string }[]>('/gateways')
  await page.goto(appUrl('/settings'))
  await page.locator('summary', { hasText: 'Network' }).click()
  await expect(
    page.getByText(
      /network can't see your home's address\. Every stream passes Cloudflare's relay, which can't see what you watch but sees both IP addresses\. Streams may be slower/,
    ),
  ).toBeVisible()
  const box = page.getByLabel('Untrusted network', { exact: true })
  await expect(box).not.toBeChecked() // off by default
  await box.check()
  await page.reload()
  await page.locator('summary', { hasText: 'Network' }).click()
  await expect(box).toBeChecked()

  await page.goto(appUrl(`/g/${id}`))
  await expect(
    page.getByText(
      /^Untrusted network is on in Settings, and no relay over TLS \(443\)/,
    ),
  ).toBeVisible({ timeout: 30_000 })
  await page.goto(appUrl('/diagnostics'))
  await page.getByRole('button', { name: 'Test connection' }).click()
  await expect(report(page)).toContainText(
    /relay forced: untrusted network \(Settings\)[\s\S]*relay: unavailable \(no TURN server on TLS 443 from the broker\)[\s\S]*Untrusted network/,
    { timeout: 30_000 },
  )
  await expect(report(page)).not.toContainText('path:')
})

// Buttons, not ?relay / ?debug: a TV can't edit the URL.
test('dock Force relay: the library tunnels over TURN, the badge says it is forced (#945) @diagnostics', async ({
  paired,
}) => {
  const { page } = paired
  await page.addInitScript(() => localStorage.setItem('streamiq.debug', '1'))
  await page.reload()
  await openDock(page)
  await page.getByLabel('Force relay (TURN) on next connect').check()
  await openLibrary(page) // a tunnel request made it
  await page
    .locator('header .chip')
    .getByRole('button', { name: 'Relayed · forced' })
    .click({ timeout: 30_000 })
  await expect(
    page.getByText(
      /opened with Force relay on in this browser, .* · [\d.,]+ MB relayed · turn it off in Diagnostics → Force relay \(TURN\)/,
    ),
  ).toBeVisible()
  await expect(page.getByText(/couldn't connect directly/)).toHaveCount(0)
})

test('Copy report: the clipboard holds the report @diagnostics', async ({
  paired,
}) => {
  const { page } = paired
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto(appUrl('/diagnostics'))
  await expect(report(page)).toContainText(/codecs: h264 .* L\d/) // probe done: the report is final
  await page.getByRole('button', { name: 'Copy report' }).click()
  await expect(page.getByText('Copied.', { exact: true })).toBeVisible()
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  // A Windows clipboard holds CRLF line ends.
  expect(copied.replaceAll('\r\n', '\n')).toBe(await report(page).textContent())
})

test('Send to gateway (#1033): a problem report on the gateway, in Activity with Copy @diagnostics', async ({
  paired,
}) => {
  const { page, user, gateway } = paired
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  // Activity before: a gateway without reports shows no list.
  await openActivity(page)
  await expect(page.getByRole('table', { name: 'Tunnels' })).toBeVisible()
  await expect(page.getByText(/^Problem reports/)).toHaveCount(0)
  await page.goto(appUrl('/diagnostics'))
  await expect(report(page)).toContainText(/codecs: h264 .* L\d/) // probe done: the report is final
  await page.getByRole('button', { name: 'Send to gateway' }).click()
  await expect(page.getByText('Sent', { exact: true })).toBeVisible()
  const [stored] = problemReports(gateway.stateDir)
  expect(stored, JSON.stringify(stored)).toMatchObject({
    kind: 'diagnostics',
    gatewayVersion: expect.any(String),
    health: { jellyfinReachable: expect.any(Boolean) },
  })
  expect(stored.text).toMatch(
    /^StreamIQ problem report\ntime: \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d\ntotals: page up [\dhms ]+ · tunnel up [\dhms ]+, \d+ requests, \d+ failed · JS heap \d+ of \d+ MB\nbuild: \S+\nbrowser: .*\nscreen: .*\ncodecs: h264 .*\nsettings: quality .*\ndiagnostics: off\nrelay forced: no\nnetwork: .*\nmemory: JS heap \d+ of \d+ MB · device [\d.]+ GB\npage: \/diagnostics\nopened: \/diagnostics\nlast used gateway at page load: \S+\ngateway at page load: \S+ ".*" online · last seen \S+\npicked: \S+ \((last used|first online)\)\nlast used gateway now: \S+\nstorage: localStorage works · IndexedDB works · Cache API works · persistent (yes|no) · used \d+ of \d+ MB\nstored values: settings\.quality .*\n(stored throughput: .*\n)*other stored entries: .*\npairing: client key yes · pin for \S+ yes\n\ndiagnostics \(\d+\):\nStreamIQ diagnostics\n/,
  )
  // The last 5 minutes, as the player's report has them.
  expect(stored.text).toMatch(
    /\nevents \(\d+\):\n[\s\S]*page: \/diagnostics\n[\s\S]*\ntunnel requests \(\d+\):\n.* \/streamiq\/\S+ /,
  )
  expect(stored.text).not.toContain(user.email)
  await openActivity(page)
  // The list carries sizes, not bodies: the text and log lines load when it's opened.
  const row = page.locator('summary', {
    hasText: /Diagnostics · \d+ KB · \d+ log lines?$/,
  })
  await expect(row).toHaveCount(1)
  await row.click()
  await expect(page.getByText(/health at receipt: Jellyfin/)).toBeVisible()
  await page.getByRole('button', { name: 'Copy', exact: true }).click()
  await expect(page.getByText('Copied.', { exact: true })).toBeVisible()
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  // A Windows clipboard holds CRLF line ends.
  expect(copied.replaceAll('\r\n', '\n')).toMatch(
    /^gateway: .*\nreceived: [\s\S]*\n\nStreamIQ problem report\n[\s\S]*\n\ngateway log \(\d+, \D+([+-]\d\d:\d\d)?\):\n.*\d{3}\D* INFO gateway: /,
  )
  // An admin reads the gateway's log lines of this device's tunnels, stored as
  // JSON records with the session as an attribute, shown compact: local time with
  // ms, level, msg, then the attributes.
  expect(stored.log.join('\n')).toMatch(
    /"msg":"gateway: tunnel GET \/\S* -> 200 \d+ ms \d+ B","session":"[^"]+"/,
  )
  await expect(page.getByLabel('Gateway log')).toContainText(
    /\d{3}\D* INFO gateway: tunnel GET \/\S* -> 200 \d+ ms \d+ B session=\S+/,
  )
  // A report gone between the list and opening it (pruned): an error line.
  await page.goto(appUrl('/diagnostics'))
  await expect(report(page)).toContainText(/codecs: h264 .* L\d/)
  await page.getByRole('button', { name: 'Send to gateway' }).click()
  await expect.poll(() => problemReports(gateway.stateDir).length).toBe(2)
  await openActivity(page)
  const rows = page.locator('summary', { hasText: /Diagnostics · / })
  await expect(rows).toHaveCount(2)
  dropProblemReport(gateway.stateDir, problemReports(gateway.stateDir)[1].id)
  await rows.first().click()
  await expect(page.getByRole('alert')).toContainText(
    "Couldn't load this report",
  )
})

test('gateway choice (#1190): a report after a switch keeps what the page load saw and picked @diagnostics', async ({
  paired,
}) => {
  const { page, user, gateway } = paired
  const list = await user.api<{ id: string; name: string }[]>('/gateways')
  const [{ id, name }] = list
  const away = '00000000-0000-4000-8000-000000001190'
  await page.route('**/api/gateways', (route) =>
    route.fulfill({
      json: [
        { ...list[0], id: away, name: 'Away', online: false, lastSeenAt: null },
        ...list,
      ],
    }),
  )
  await page.evaluate(
    (x) => localStorage.setItem('streamiq.lastGateway', x),
    away,
  )
  await fakePin(page, away)
  await page.goto(appUrl('/'))
  await expect(page).toHaveURL(appUrl(`/g/${id}`)) // the online one (#1191)
  const nav = page.getByRole('navigation', { name: 'Main' })
  const switchTo = async (hasText: string) => {
    await nav.getByRole('link', { name: 'Gateways' }).click()
    await page
      .locator('ul.cards > li', { hasText })
      .getByRole('button', { name: 'Switch' })
      .click()
  }
  await switchTo('Away')
  await nav.getByRole('link', { name: 'Library' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await switchTo(name)
  await nav.getByRole('link', { name: 'Settings' }).click()
  await page.locator('summary', { hasText: 'Diagnostics' }).click()
  await page.getByRole('link', { name: /^Client info/ }).click()
  await page.getByRole('button', { name: 'Send to gateway' }).click()
  await expect(page.getByText('Sent', { exact: true })).toBeVisible()
  const [stored] = problemReports(gateway.stateDir)
  expect(stored.text).toContain(
    [
      'opened: /',
      `last used gateway at page load: ${away}`,
      `gateway at page load: ${away} "Away" offline · last seen never`,
      `gateway at page load: ${id} "${name}" online · last seen `,
    ].join('\n'),
  )
  expect(stored.text).toContain(
    `\npicked: ${id} (first online)\nlast used gateway now: ${id}\n`,
  )
  expect(stored.text).toContain(`pin for ${away} yes · pin for ${id} yes\n`)
  expect(stored.text).toMatch(
    new RegExp(`page: /g/${away}\\n[\\s\\S]*tunnel to ${away} not opened: `),
  )
})

test("a member's problem report (#1075): stored with the gateway's log lines, answered without them @diagnostics", async ({
  browser,
  paired,
}) => {
  const { user: A, gateway, gatewayCtx } = paired
  const B = await signUp(uniqueEmail('report-member'))
  await join(A, B)
  const b = await newPage(browser) // own client key
  await b.goto(appUrl('/gateways'))
  await signIn(b, B, A.tenantId)
  await pair(b, gatewayCtx, gateway.pageUrl)
  await b.goto(appUrl('/diagnostics'))
  await expect(report(b)).toContainText(/codecs: h264 .* L\d/) // probe done
  await b.getByRole('button', { name: 'Send to gateway' }).click()
  await expect(b.getByText('Sent', { exact: true })).toBeVisible()
  const [stored] = problemReports(gateway.stateDir)
  expect(stored.log.join('\n')).toMatch(
    /"msg":"gateway: tunnel GET \/\S* -> 200 \d+ ms \d+ B","session":"[^"]+"/,
  )
  await openActivity(b)
  // A member's row counts no log lines: they aren't theirs to read.
  await b.locator('summary', { hasText: /Diagnostics · \d+ KB$/ }).click()
  await expect(b.getByText(/health at receipt: Jellyfin/)).toBeVisible()
  await expect(b.getByLabel('Gateway log')).toHaveCount(0)
})

test('problem report head (#1049): diagnostics on, collapsed / on, open @diagnostics', async ({
  paired,
}) => {
  const { page, gateway } = paired
  await page.addInitScript(() => localStorage.setItem('streamiq.debug', '1'))
  await page.goto(appUrl('/diagnostics'))
  await expect(report(page)).toContainText(/codecs: h264 .* L\d/) // probe done
  const send = async () => {
    const n = problemReports(gateway.stateDir).length
    await page.getByRole('button', { name: 'Send to gateway' }).click()
    await expect.poll(() => problemReports(gateway.stateDir).length).toBe(n + 1)
    return problemReports(gateway.stateDir)[n].text as string
  }
  expect(await send()).toContain('\ndiagnostics: on, collapsed\n')
  await openDock(page)
  expect(await send()).toContain('\ndiagnostics: on, open\n')
})

test('unpaired: a never-paired browser of the same user fails at connect @diagnostics', async ({
  browser,
  paired,
}) => {
  const b = await signedInPage(browser, paired.user, '/diagnostics')
  await b.getByRole('button', { name: 'Test connection' }).click()
  await expect(report(b)).toContainText(
    /paired: no\s+failed at connect .*not paired/,
  )
  await b.context().close()
})
