import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  lang,
  locale,
  localeFor,
  message,
  plural,
  resolveLang,
  t,
  tNodes,
} from './i18n.ts'

test('resolveLang: the stored choice, else German for a de browser, else English', () => {
  assert.equal(resolveLang('en', 'de-DE'), 'en')
  assert.equal(resolveLang('de', 'en-US'), 'de')
  assert.equal(resolveLang('auto', 'de-AT'), 'de')
  assert.equal(resolveLang('auto', 'DE'), 'de')
  assert.equal(resolveLang('auto', 'en-GB'), 'en')
  assert.equal(resolveLang('auto', 'fr-FR'), 'en')
})

test("localeFor: the browser's locale when it is that language, else the language", () => {
  assert.equal(localeFor('en', 'en-GB'), 'en-GB')
  assert.equal(localeFor('de', 'de-CH'), 'de-CH')
  assert.equal(localeFor('de', 'en-US'), 'de')
  assert.equal(localeFor('en', 'de-DE'), 'en')
  assert.equal(localeFor('en', 'fr-FR'), 'en')
})

test('node --test runs in English, whatever the machine locale', () => {
  assert.equal(lang, 'en')
  assert.equal(locale, 'en')
  assert.equal(t('nav.library'), 'Library')
})

test('message: the map of the locale, vars filled, numbers formatted in it', () => {
  assert.equal(message('de-DE', 'nav.library'), 'Mediathek')
  assert.equal(message('en-GB', 'nav.library'), 'Library')
  assert.equal(
    message('de', 'auth.failedCode', { code: 'auth/x' }),
    'Anmeldung fehlgeschlagen (auth/x). Versuche es erneut.',
  )
  assert.match(
    message('de', 'playback.autoplayHint', { seconds: 1500 }),
    /von 1\.500 s/,
  )
  assert.match(
    message('en', 'playback.autoplayHint', { seconds: 1500 }),
    /a 1,500 s/,
  )
})

test('plural: the Intl.PluralRules form, other as fallback, {n} formatted', () => {
  const forms = { one: '{n} file', other: '{n} files' }
  assert.equal(plural('en', forms, 1), '1 file')
  assert.equal(plural('en', forms, 0), '0 files')
  assert.equal(plural('de', forms, 1200), '1.200 files')
  assert.equal(plural('en', { other: '{n} x' }, 1), '1 x')
})

test('tNodes: nodes take their placeholders, vars fill the rest', () => {
  assert.deepEqual(tNodes('gateways.jailHint', { cmd: 'CMD' }), [
    'The offline jail is on: Jellyfin has no internet, so online lookups fail until you run ',
    'CMD',
    ' on the gateway.',
  ])
  assert.deepEqual(
    tNodes('update.notHappened', { log: 'LOG' }, { to: '2', version: '1' }),
    [
      "The update to v2 hasn't happened: the gateway still runs v1. It failed or is still backing up: see ",
      'LOG',
      ' next to the gateway, at home.',
    ],
  )
})
