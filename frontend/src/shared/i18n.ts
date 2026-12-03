// The app's language: English or German, per device. Resolved once
// per page load (picking another reloads), so t() is a plain function.
// Keys are `<area>.<name>`; `{name}` in a message is filled from vars.
export type Lang = 'en' | 'de'
export type LangChoice = Lang | 'auto'
/** Plural forms by Intl.PluralRules category; `other` is the fallback. */
export type Plural = Partial<Record<Intl.LDMLPluralRule, string>> & {
  other: string
}
type Vars = Record<string, string | number>

const en = {
  'nav.main': 'Main',
  'nav.gateways': 'Gateways',
  'nav.library': 'Library',
  'nav.photos': 'Photos',
  'nav.household': 'Household',
  'nav.settings': 'Settings',

  'shell.home': 'StreamIQ home',
  'shell.useAsScreen': 'Use as screen',
  'shell.ok': 'OK',
  'shell.notFound': 'Page not found.',
  'shell.toGateways': 'Go to your gateways',

  'signin.tagline': 'Your home media, anywhere.',
  'signin.privacy': 'Your files never leave your hardware.',
  'signin.google': 'Continue with Google',
  'signin.or': 'or',
  'signin.email': 'Email',
  'signin.password': 'Password',
  'signin.showPassword': 'Show password',
  'signin.hidePassword': 'Hide password',
  'signin.signIn': 'Sign in',
  'signin.createAccount': 'Create account',
  'signin.haveAccount': 'Have an account?',
  'signin.newHere': 'New here?',
  'signin.signInInstead': 'Sign in instead',
  'signin.createAnAccount': 'Create an account',

  'auth.wrong': 'Wrong email or password.',
  'auth.popupClosed': 'Sign-in window was closed before finishing.',
  'auth.invalidEmail': 'Enter a valid email address.',
  'auth.missingEmail': 'Enter your email address.',
  'auth.missingPassword': 'Enter your password.',
  'auth.weakPassword': 'Choose a password with at least 6 characters.',
  'auth.emailInUse':
    'An account with this email already exists. Sign in instead.',
  'auth.disabled': 'This account is disabled.',
  'auth.tooMany': 'Too many attempts. Wait a few minutes and try again.',
  'auth.network':
    "Can't reach the sign-in service. Check your connection and try again.",
  'auth.otherCredential':
    'This email already signs in another way. Use email and password.',
  'auth.popupBlocked':
    'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.',
  'auth.failed': 'Sign-in failed. Try again.',
  'auth.failedCode': 'Sign-in failed ({code}). Try again.',

  'settings.title': 'Settings',
  'settings.language': 'Language',
  'settings.languageAuto': 'Automatic (browser)',
  'settings.languageHint': 'This device only. Changing it reloads the page.',
  'settings.households': 'Households',
  'settings.account': 'Account',
  'settings.aliasHint':
    'What members of your households see instead of your email.',
  'settings.signOut': 'Sign out',
  'settings.deleteAccount': 'Delete account',
  'settings.playback': 'Playback',
  'settings.display': 'Display',
  'settings.tvHint':
    'Larger text and a margin for TVs that crop the picture edges. This device only.',
  'settings.network': 'Network',
  'settings.untrusted': 'Untrusted network',
  'settings.untrustedHint':
    "For a hotel, café or other network you don't trust: that network can't see your home's address. Every stream passes Cloudflare's relay, which can't see what you watch but sees both IP addresses. Streams may be slower, and at home it gains nothing. This device only.",
  'settings.diagnostics': 'Diagnostics',
  'settings.diagnosticsHint':
    'Connection, CPU and memory details on every page, to report a problem.',
  'settings.clientInfo': 'Client info + connection test',
  'settings.clientInfoHint':
    'What this browser can play, and a speed test to your gateway.',
  'settings.householdGateway': 'Household & gateway',
  'settings.household': 'Household',
  'settings.gateway': 'Gateway',
  'settings.gatewayOnline': '{name} (online)',
  'settings.gatewayOffline': '{name} (offline)',
  'settings.none': 'None',

  'playback.deviceOnly': 'These apply to this device only.',
  'playback.autoplay': 'Autoplay',
  'playback.autoplayHint':
    'At the end of an episode, the next one starts after a {seconds} s countdown you can cancel.',
  'playback.compatible': 'Compatible mode',
  'playback.compatibleHint':
    'For old TVs: plays everything in the safest format, costs more work on your home PC.',
  'playback.dataSaver': 'Data saver',
  'playback.automatic': 'Automatic',
  'playback.on': 'On',
  'playback.off': 'Off',
  'playback.onNow': 'On now',
  'playback.offNow': 'Off now',
  'playback.saverHint':
    '{state}: Auto quality stays at 480p and the speed test uses ~3 MB instead of up to ~50 MB. Automatic turns it on on mobile data or when the browser asks to save data. This browser reports: {net}.',
  'playback.net': 'connection {type}, save data {saveData}',
  'playback.netUnknown': 'unknown',
  'playback.netOn': 'on',
  'playback.netOff': 'off',
  'playback.netNone': 'nothing (no Network Information API)',
  'playback.speed': 'Measure connection speed',
  'playback.every30m': 'Every 30 min',
  'playback.every2h': 'Every 2 h',
  'playback.everyDay': 'Every day',
  'playback.speedHint':
    'Auto quality measures the speed to your home PC when a video starts, at most this often per connection. Off: it uses the last result, or no limit.',
  'playback.raw': 'Raw quality option',
  'playback.rawHint':
    "Adds Raw to the player's quality menu: plays original streams with no check of what this device can decode, so they may not play.",

  'deleteAccount.intro':
    "This deletes your StreamIQ account and your membership in every household. It can't be undone.",
  'deleteAccount.lastMember':
    "You're their last member, so these households go too:",
  'deleteAccount.confirm': 'Type {word} to confirm',
  'deleteAccount.word': 'delete',
  'deleteAccount.onlyAdmin':
    "You're the only admin of a household that has other members. Make someone else admin there, or delete that household, first.",
} satisfies Record<string, string | Plural>

type Messages = typeof en

// Typed to the English keys: a missing or extra German string fails tsc.
const de: Messages = {
  'nav.main': 'Hauptmenü',
  'nav.gateways': 'Gateways',
  'nav.library': 'Mediathek',
  'nav.photos': 'Fotos',
  'nav.household': 'Haushalt',
  'nav.settings': 'Einstellungen',

  'shell.home': 'StreamIQ-Startseite',
  'shell.useAsScreen': 'Als Bildschirm nutzen',
  'shell.ok': 'OK',
  'shell.notFound': 'Seite nicht gefunden.',
  'shell.toGateways': 'Zu deinen Gateways',

  'signin.tagline': 'Deine Medien von zu Hause, überall.',
  'signin.privacy': 'Deine Dateien verlassen nie deine Hardware.',
  'signin.google': 'Weiter mit Google',
  'signin.or': 'oder',
  'signin.email': 'E-Mail',
  'signin.password': 'Passwort',
  'signin.showPassword': 'Passwort anzeigen',
  'signin.hidePassword': 'Passwort verbergen',
  'signin.signIn': 'Anmelden',
  'signin.createAccount': 'Konto erstellen',
  'signin.haveAccount': 'Schon ein Konto?',
  'signin.newHere': 'Neu hier?',
  'signin.signInInstead': 'Stattdessen anmelden',
  'signin.createAnAccount': 'Konto erstellen',

  'auth.wrong': 'E-Mail-Adresse oder Passwort falsch.',
  'auth.popupClosed': 'Das Anmeldefenster wurde vor dem Abschluss geschlossen.',
  'auth.invalidEmail': 'Gib eine gültige E-Mail-Adresse ein.',
  'auth.missingEmail': 'Gib deine E-Mail-Adresse ein.',
  'auth.missingPassword': 'Gib dein Passwort ein.',
  'auth.weakPassword': 'Wähle ein Passwort mit mindestens 6 Zeichen.',
  'auth.emailInUse':
    'Zu dieser E-Mail-Adresse gibt es schon ein Konto. Melde dich stattdessen an.',
  'auth.disabled': 'Dieses Konto ist deaktiviert.',
  'auth.tooMany':
    'Zu viele Versuche. Warte ein paar Minuten und versuche es dann erneut.',
  'auth.network':
    'Der Anmeldedienst ist nicht erreichbar. Prüfe deine Verbindung und versuche es erneut.',
  'auth.otherCredential':
    'Mit dieser E-Mail-Adresse meldest du dich schon anders an. Nutze E-Mail und Passwort.',
  'auth.popupBlocked':
    'Dein Browser hat das Anmeldefenster blockiert. Erlaube Pop-ups für diese Seite und versuche es erneut.',
  'auth.failed': 'Anmeldung fehlgeschlagen. Versuche es erneut.',
  'auth.failedCode': 'Anmeldung fehlgeschlagen ({code}). Versuche es erneut.',

  'settings.title': 'Einstellungen',
  'settings.language': 'Sprache',
  'settings.languageAuto': 'Automatisch (Browser)',
  'settings.languageHint':
    'Nur dieses Gerät. Eine Änderung lädt die Seite neu.',
  'settings.households': 'Haushalte',
  'settings.account': 'Konto',
  'settings.aliasHint':
    'Was die Mitglieder deiner Haushalte statt deiner E-Mail-Adresse sehen.',
  'settings.signOut': 'Abmelden',
  'settings.deleteAccount': 'Konto löschen',
  'settings.playback': 'Wiedergabe',
  'settings.display': 'Anzeige',
  'settings.tvHint':
    'Größere Schrift und ein Rand für Fernseher, die den Bildrand abschneiden. Nur dieses Gerät.',
  'settings.network': 'Netzwerk',
  'settings.untrusted': 'Fremdes Netzwerk',
  'settings.untrustedHint':
    'Für ein Hotel, Café oder anderes Netzwerk, dem du nicht traust: Es sieht die Adresse deines Zuhauses nicht. Jeder Stream läuft über das Relay von Cloudflare, das nicht sieht, was du schaust, aber beide IP-Adressen. Streams können langsamer sein, und zu Hause bringt es nichts. Nur dieses Gerät.',
  'settings.diagnostics': 'Diagnose',
  'settings.diagnosticsHint':
    'Verbindungs-, CPU- und Speicherdetails auf jeder Seite, um ein Problem zu melden.',
  'settings.clientInfo': 'Client-Info + Verbindungstest',
  'settings.clientInfoHint':
    'Was dieser Browser abspielen kann, und ein Geschwindigkeitstest zu deinem Gateway.',
  'settings.householdGateway': 'Haushalt & Gateway',
  'settings.household': 'Haushalt',
  'settings.gateway': 'Gateway',
  'settings.gatewayOnline': '{name} (online)',
  'settings.gatewayOffline': '{name} (offline)',
  'settings.none': 'Keine Auswahl',

  'playback.deviceOnly': 'Diese Einstellungen gelten nur für dieses Gerät.',
  'playback.autoplay': 'Automatisch weiter',
  'playback.autoplayHint':
    'Am Ende einer Folge startet die nächste nach einem Countdown von {seconds} s, den du abbrechen kannst.',
  'playback.compatible': 'Kompatibilitätsmodus',
  'playback.compatibleHint':
    'Für alte Fernseher: spielt alles im sichersten Format ab, kostet aber deinen PC zu Hause mehr Arbeit.',
  'playback.dataSaver': 'Datensparmodus',
  'playback.automatic': 'Automatisch',
  'playback.on': 'An',
  'playback.off': 'Aus',
  'playback.onNow': 'Gerade an',
  'playback.offNow': 'Gerade aus',
  'playback.saverHint':
    '{state}: Die Qualität Auto bleibt bei 480p, und der Geschwindigkeitstest braucht ~3 MB statt bis zu ~50 MB. Automatisch schaltet ihn bei mobilen Daten ein oder wenn der Browser ums Datensparen bittet. Dieser Browser meldet: {net}.',
  'playback.net': 'Verbindung {type}, Daten sparen {saveData}',
  'playback.netUnknown': 'unbekannt',
  'playback.netOn': 'an',
  'playback.netOff': 'aus',
  'playback.netNone': 'nichts (keine Network Information API)',
  'playback.speed': 'Verbindungsgeschwindigkeit messen',
  'playback.every30m': 'Alle 30 min',
  'playback.every2h': 'Alle 2 h',
  'playback.everyDay': 'Täglich',
  'playback.speedHint':
    'Die Qualität Auto misst beim Start eines Videos die Geschwindigkeit zu deinem PC zu Hause, höchstens so oft pro Verbindung. Aus: Sie nimmt das letzte Ergebnis oder keine Grenze.',
  'playback.raw': 'Qualitätsoption Raw',
  'playback.rawHint':
    'Fügt Raw zum Qualitätsmenü des Players hinzu: spielt die Original-Streams ohne Prüfung, was dieses Gerät dekodieren kann, sie spielen also vielleicht nicht.',

  'deleteAccount.intro':
    'Das löscht dein StreamIQ-Konto und deine Mitgliedschaft in jedem Haushalt. Das lässt sich nicht rückgängig machen.',
  'deleteAccount.lastMember':
    'Du bist ihr letztes Mitglied, daher werden auch diese Haushalte gelöscht:',
  'deleteAccount.confirm': 'Gib {word} ein, um zu bestätigen',
  'deleteAccount.word': 'löschen',
  'deleteAccount.onlyAdmin':
    'Du bist der einzige Admin eines Haushalts mit weiteren Mitgliedern. Mach dort zuerst jemand anderen zum Admin oder lösche diesen Haushalt.',
}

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
