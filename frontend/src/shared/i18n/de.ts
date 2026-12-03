import type { en } from './en.ts'

type Messages = typeof en

// Typed to the English keys: a missing or extra German string fails tsc.
export const de: Messages = {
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
