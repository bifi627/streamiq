// The white-box pass's axe-core sweep: its own Chrome (e2e's Playwright, no repo
// dependency), signed in, TV mode as asked, paired, then axe on each path.
// axe goes in through page.evaluate (DevTools protocol), which the app's CSP
// doesn't apply to, so the policy the page was served with stays on (in the
// preview: Vite's dev variant). The preview tab can't
// take it: preview_evaluate caps at 64 KB, axe is ~550 KB. It sweeps pages by
// path, not mid-task states (an open player menu).
// usage (repo root): node .claude/skills/ux-journey/axe.mjs <base> <email> <tv|phone> <out.json> <path>...
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import path from 'node:path'

const AXE = 'https://cdnjs.cloudflare.com/ajax/libs/axe-core/4.10.2/axe.min.js'
// cdnjs's published SRI for that file; a bump changes both lines.
const AXE_SHA512 =
  'L2dmfC6LEkRQ7X+1d1KEBA3Qe/E8OvB4kSSr+luMNilFtuBsvglrQcdM9jd6uiFbeI+Pqax+M6s/vak/okidBw=='
const [base, email, device, out, ...paths] = process.argv.slice(2)
if (!paths.length) throw new Error('usage: axe.mjs <base> <email> <tv|phone> <out.json> <path>...')
const { chromium } = createRequire(path.resolve('e2e') + '/')('@playwright/test')

const axe = await (await fetch(AXE)).text()
if (createHash('sha512').update(axe).digest('base64') !== AXE_SHA512)
  throw new Error('axe-core: hash mismatch, not running it')
const browser = await chromium.launch({ channel: 'chrome' })
const ctx = await browser.newContext({
  ignoreHTTPSErrors: true,
  locale: 'en-US', // the labels below are the English UI's; the app follows navigator.language
  viewport: device === 'tv' ? { width: 1920, height: 1080 } : { width: 430, height: 932 },
})
const page = await ctx.newPage()
await page.goto(base)
await page.getByLabel('Email').fill(email)
await page.getByLabel('Password', { exact: true }).fill('preview-password')
await page.getByRole('button', { name: 'Sign in' }).click()
await page.getByLabel('Email').waitFor({ state: 'detached' })
if (device === 'tv') await page.evaluate(() => localStorage.setItem('streamiq.settings.tv', '1'))

// The preview auto-approves pairing; only this browser's It matches is left.
// Before the sweep: a page scanned while unpaired is the "not paired" notice.
await page.goto(base)
const pair = page.getByRole('button', { name: /^Pair( this browser)?$/ })
await pair.waitFor()
await pair.click()
await page.getByRole('button', { name: 'It matches' }).click()
await pair.waitFor({ state: 'detached' })

async function sweep(p) {
  await page.goto(base + p)
  await page.waitForTimeout(6000) // tunnel + artwork; no app-wide "ready" signal
  await page.evaluate(axe)
  const r = await page.evaluate(() =>
    window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] }),
  )
  // What the page showed: a "clean" on an error or unpaired page is no result.
  const seen = (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 80)
  console.log(
    p.slice(-24),
    r.violations.map((v) => `${v.id}(${v.nodes.length})`).join(' ') || 'clean',
    `[${r.passes.length} rules passed] "${seen.slice(0, 50)}"`,
  )
  return {
    path: p,
    seen,
    rulesPassed: r.passes.length,
    violations: r.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 5),
    })),
  }
}

// One page failing (a timeout, a crash) is recorded; the rest still run.
const results = []
for (const p of paths)
  results.push(
    await sweep(p).catch((e) => {
      console.log(p.slice(-24), 'FAILED', String(e).slice(0, 120))
      return { path: p, error: String(e) }
    }),
  )
writeFileSync(out, JSON.stringify(results, null, 2))
await browser.close()
