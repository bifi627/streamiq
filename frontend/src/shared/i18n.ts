// The app's language: English or German, per device. Resolved once
// per page load (picking another reloads), so t() is a plain function.
// Keys are `<area>.<name>`; `{name}` in a message is filled from vars.
import { de } from './i18n/de.ts'
import { en } from './i18n/en.ts'

export type Lang = 'en' | 'de'
export type LangChoice = Lang | 'auto'
/** Plural forms by Intl.PluralRules category; `other` is the fallback. */
export type Plural = Partial<Record<Intl.LDMLPluralRule, string>> & {
  other: string
}
type Vars = Record<string, string | number>

type Messages = typeof en

const MESSAGES: Record<Lang, Messages> = { en, de }

/** Language names in their own language, for the picker. */
export const LANG_NAMES: Record<Lang, string> = {
  en: 'English',
  de: 'Deutsch',
}

type Key = {
  [K in keyof Messages]: Messages[K] extends string ? K : never
}[keyof Messages]
type PluralKey = Exclude<keyof Messages, Key>
export type { Key as MessageKey }

const primary = (tag: string) => tag.split('-')[0].toLowerCase()

/** The stored choice, else German for a German browser, else English. */
export const resolveLang = (choice: LangChoice, browser: string): Lang =>
  choice !== 'auto' ? choice : primary(browser) === 'de' ? 'de' : 'en'

/** Dates and numbers: the browser's own locale when it is that language
 * (keeps en-GB dates), else the language itself. */
export const localeFor = (lang: Lang, browser: string) =>
  primary(browser) === lang ? browser : lang

const KEY = 'streamiq.settings.language'

// try/catch: storage can throw (private mode, blocked site data).
export function languageChoice(): LangChoice {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'en' || v === 'de' ? v : 'auto'
  } catch {
    return 'auto'
  }
}

/** Stores the choice (this device only, never the API) and reloads in it. */
export function setLanguage(choice: LangChoice) {
  try {
    if (choice === 'auto') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, choice)
  } catch {
    /* not saved: the reload keeps the current language */
  }
  location.reload()
}

// Outside a browser (node --test): English, whatever the machine's locale.
const inBrowser = typeof document !== 'undefined'
const browser = inBrowser ? navigator.language : 'en'
export const lang = resolveLang(inBrowser ? languageChoice() : 'auto', browser)
/** The one locale every toLocale*() / Intl call takes (lint: no-hardcoded-locale). */
export const locale = localeFor(lang, browser)

const fill = (locale: string, s: string, vars: Vars = {}) =>
  s.replace(/\{(\w+)\}/g, (m, k: string) => {
    const v = vars[k]
    return v === undefined
      ? m
      : typeof v === 'number'
        ? v.toLocaleString(locale)
        : v
  })

/** A message in the language of locale; t() is the app's. */
export const message = (locale: string, key: Key, vars?: Vars) =>
  fill(locale, MESSAGES[resolveLang('auto', locale)][key] as string, vars)

/** The plural form for n; `{n}` is n, formatted. */
export const plural = (locale: string, forms: Plural, n: number, vars?: Vars) =>
  fill(locale, forms[new Intl.PluralRules(locale).select(n)] ?? forms.other, {
    n,
    ...vars,
  })

export const t = (key: Key, vars?: Vars) => message(locale, key, vars)
export const tn = (key: PluralKey, n: number, vars?: Vars) =>
  plural(locale, MESSAGES[lang][key] as Plural, n, vars)

/** t() with nodes (a <code>, a link) for some placeholders, so a sentence
 * keeps its word order in every language; give each node a key. */
export const tNodes = <N>(key: Key, nodes: Record<string, N>, vars?: Vars) =>
  t(key, vars)
    .split(/\{(\w+)\}/)
    .map((p, i) => (i % 2 ? (nodes[p] ?? `{${p}}`) : p))
