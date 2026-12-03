import { t } from '../../shared/i18n.ts'

// Readable text for every auth failure the sign-in page can hit: never
// Firebase's raw "Firebase: Error (auth/…)." text.
const wrong = 'auth.wrong'
const popupClosed = 'auth.popupClosed'
const authErrors: Record<string, Parameters<typeof t>[0]> = {
  'auth/invalid-email': 'auth.invalidEmail',
  'auth/missing-email': 'auth.missingEmail',
  'auth/missing-password': 'auth.missingPassword',
  'auth/weak-password': 'auth.weakPassword',
  'auth/email-already-in-use': 'auth.emailInUse',
  // Firebase's own default (email enumeration protection) only ever sends
  // invalid-credential; the older two map to the same line.
  'auth/invalid-credential': wrong,
  'auth/wrong-password': wrong,
  'auth/user-not-found': wrong,
  'auth/user-disabled': 'auth.disabled',
  'auth/too-many-requests': 'auth.tooMany',
  'auth/network-request-failed': 'auth.network',
  'auth/account-exists-with-different-credential': 'auth.otherCredential',
  'auth/popup-closed-by-user': popupClosed,
  'auth/cancelled-popup-request': popupClosed,
  'auth/popup-blocked': 'auth.popupBlocked',
}

export function authMessage(e: unknown) {
  const code = (e as { code?: unknown } | null)?.code
  if (typeof code !== 'string') return t('auth.failed')
  const key = authErrors[code]
  // Any other code: our sentence, the code kept for a bug report.
  return key ? t(key) : t('auth.failedCode', { code })
}
