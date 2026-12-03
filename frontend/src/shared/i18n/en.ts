import type { Plural } from '../i18n.ts'

export const en = {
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
