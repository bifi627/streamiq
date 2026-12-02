// The white-box pass's axe-core sweep: its own Chrome (e2e's Playwright, no repo
// dependency), signed in, TV mode as asked, paired, then axe on each path.
// The app's CSP blocks injected scripts, so this browser bypasses it; the
// preview tab can't (preview_evaluate caps at 64 KB, axe is ~550 KB).
// usage (repo root): node .claude/skills/ux-journey/axe.mjs <base> <email> <tv|phone> <out.json> <path>...
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import path from 'node:path'

const AXE = 'https://cdnjs.cloudflare.com/ajax/libs/axe-core/4.10.2/axe.min.js'
const [base, email, device, out, ...paths] = process.argv.slice(2)
if (!paths.length) throw new Error('usage: axe.mjs <base> <email> <tv|phone> <out.json> <path>...')
const { chromium } = createRequire(path.resolve('e2e') + '/')('@playwright/test')

const axe = await (await fetch(AXE)).text()
const browser = await chromium.launch({ channel: 'chrome' })
const ctx = await browser.newContext({
  ignoreHTTPSErrors: true,
  bypassCSP: true,
  viewport: device === 'tv' ? { width: 1920, height: 1080 } : { width: 390, height: 844 },
})
const page = await ctx.newPage()
await page.goto(base)
await page.getByLabel('Email').fill(email)
await page.getByLabel('Password', { exact: true }).fill('preview-password')
await page.getByRole('button', { name: 'Sign in' }).click()
await page.getByLabel('Email').waitFor({ state: 'detached' })
if (device === 'tv') await page.evaluate(() => localStorage.setItem('streamiq.settings.tv', '1'))

// The preview auto-approves pairing; only this browser's It matches is left.
async function pairIfAsked() {
  const pair = page.getByRole('button', { name: /^Pair( this browser)?$/ })
  if (!(await pair.isVisible())) return
  await pair.click()
  await page.getByRole('button', { name: 'It matches' }).click()
  await page.getByText('Does the gateway show this code?').waitFor({ state: 'detached' })
  await page.reload()
}

const results = []
for (const p of paths) {
  await page.goto(base + p)
  await page.waitForTimeout(3000) // tunnel + artwork; no app-wide "ready" signal
  await pairIfAsked()
  await page.waitForTimeout(2000)
  await page.addScriptTag({ content: axe })
  const r = await page.evaluate(() =>
    window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] }),
  )
  results.push({
    path: p,
    violations: r.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 5),
    })),
  })
  console.log(p, r.violations.map((v) => `${v.id}(${v.nodes.length})`).join(' ') || 'clean')
}
writeFileSync(out, JSON.stringify(results, null, 2))
await browser.close()
