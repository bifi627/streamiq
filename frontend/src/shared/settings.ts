// Per-device user settings, in localStorage: per device by design (no
// account sync, nothing goes to the API); missing/invalid/unreadable = the default.
// A new one also goes into storageReport.ts's list.
// Read at playback start, so a change applies from the next playback.
import {
  saverOn,
  toQuality,
  type Quality,
  type SaverMode,
} from '../features/player/profile'
import { guessTv } from '../features/tv/tv'
import { DEFAULT_EVERY, toEvery, type Every } from './speedPolicy'
import { readStored, writeStored } from './stored'

const KEY = 'streamiq.settings.compatible'
const RAW_KEY = 'streamiq.settings.raw'
const QUALITY_KEY = 'streamiq.settings.quality'

const flag = (key: string) => readStored(key) === '1'
const setFlag = (key: string, on: boolean) => writeStored(key, on ? '1' : null)

/** Compatible mode: the most restrictive device profile (profile.ts). */
export const compatibleOn = () => flag(KEY)
export const setCompatible = (on: boolean) => setFlag(KEY, on)

/** The Raw quality option: original streams, no capability probe. */
export const rawOn = () => flag(RAW_KEY)
export const setRaw = (on: boolean) => setFlag(RAW_KEY, on)

/** The player's quality picker; applies at once (the player reloads).
 * A stored Raw without its setting, or Source/Raw in compatible mode, plays
 * as Auto; the stored choice is kept for when that changes. */
export function quality(): Quality {
  const q = toQuality(readStored(QUALITY_KEY))
  if (q === 'Raw' && !rawOn()) return 'Auto'
  if ((q === 'Source' || q === 'Raw') && compatibleOn()) return 'Auto'
  return q
}

export const setQuality = (q: Quality) => writeStored(QUALITY_KEY, q)

/** Untrusted network: every tunnel over the TLS 443 relay, never direct
 * (relay.ts forcing). */
const UNTRUSTED_KEY = 'streamiq.settings.untrusted'
export const untrustedOn = () => flag(UNTRUSTED_KEY)
export const setUntrusted = (on: boolean) => setFlag(UNTRUSTED_KEY, on)

/** Autoplay: the next episode after a countdown at the end (NextCard.tsx);
 * on unless turned off. */
const AUTOPLAY_OFF_KEY = 'streamiq.settings.autoplayOff'
export const autoplayOn = () => !flag(AUTOPLAY_OFF_KEY)
export const setAutoplay = (on: boolean) => setFlag(AUTOPLAY_OFF_KEY, !on)

/** Data saver: Automatic (unset) / On / Off. Read on every
 * measurement and playback start. */
const SAVER_KEY = 'streamiq.settings.dataSaver'
export function dataSaver(): SaverMode {
  const v = readStored(SAVER_KEY)
  return v === 'on' || v === 'off' ? v : 'auto'
}
export const setDataSaver = (mode: SaverMode) =>
  writeStored(SAVER_KEY, mode === 'auto' ? null : mode)
/** The browser's network hint (Network Information API; Chromium only). */
export const netInfo = () =>
  (
    navigator as Navigator & {
      connection?: { saveData?: boolean; type?: string }
    }
  ).connection
export const dataSaverOn = () => saverOn(dataSaver(), netInfo())

/** "Measure connection speed": how long a reading is used before Auto
 * playback measures again, or Off (only /diagnostics measures). */
const SPEED_KEY = 'streamiq.settings.speedEvery'
export const speedEvery = () => toEvery(readStored(SPEED_KEY))
export const setSpeedEvery = (v: Every) =>
  writeStored(SPEED_KEY, v === DEFAULT_EVERY ? null : v)

/** TV mode: larger root size + 5 % safe-area padding (index.css
 * `html.tv`). Stored '1' / '0'; unset = first visit, where the TV guess
 * (tv.ts) picks the default: a known TV stores on, an unsure one asks. */
const TV_KEY = 'streamiq.settings.tv'
const tvStored = () => readStored(TV_KEY, '0') // unreadable: off, and never ask
export const tvOn = () => tvStored() === '1'
export function setTv(on: boolean) {
  writeStored(TV_KEY, on ? '1' : '0')
  document.documentElement.classList.toggle('tv', on)
  dispatchEvent(new Event(TV_EVENT))
}
const TV_EVENT = 'streamiq:tv'
/** useSyncExternalStore's subscribe for tvOn (setTv changes it). */
export function onTv(cb: () => void) {
  addEventListener(TV_EVENT, cb)
  return () => removeEventListener(TV_EVENT, cb)
}
const guess = () => guessTv(navigator.userAgent, navigator.maxTouchPoints)
/** First visit on an Android box that may be a TV: ask once. */
export const askTv = () => tvStored() === null && guess() === 'unsure'
export function applyTv() {
  if (tvStored() === null && guess() === 'tv') setTv(true)
  else document.documentElement.classList.toggle('tv', tvOn())
}

/** The last-used gateway: the last one opened or chosen by hand on this device. */
const LAST_GATEWAY_KEY = 'streamiq.lastGateway'
export const lastGateway = () => readStored(LAST_GATEWAY_KEY)
export function setLastGateway(id: string) {
  writeStored(LAST_GATEWAY_KEY, id)
  setActiveGateway(id)
}

/** This page load's gateway outside the gateway routes (shell.ts): the one
 * picked by the app or by hand, else the last used. */
let active: string | null = null
export const activeGateway = () => active ?? lastGateway()
/** An automatic pick: never stored as last used. */
export function setActiveGateway(id: string) {
  active = id
  dispatchEvent(new Event(ACTIVE_GATEWAY_EVENT))
}
const ACTIVE_GATEWAY_EVENT = 'streamiq:activeGateway'
/** useSyncExternalStore's subscribe for activeGateway. */
export function onActiveGateway(cb: () => void) {
  addEventListener(ACTIVE_GATEWAY_EVENT, cb)
  return () => removeEventListener(ACTIVE_GATEWAY_EVENT, cb)
}
