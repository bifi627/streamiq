// The player's quality picker: which options, their labels and
// hints. Auto names the measured link and its pick; Source warns
// when it is faster than the link; compatible mode disables Source and Raw.
// Bitrates and "no limit" show in debug mode only.
import {
  QUALITY,
  qualities,
  sourceHint,
  type Quality,
  type Size,
} from './profile.ts'
import { locale, t } from '../../shared/i18n.ts'

/** The measured link (Mbps) and Auto's pick from it, as of the last load. */
export type Link = { mbps?: number; auto: Quality; saver?: boolean }

export type Option = {
  value: Quality
  label: string
  hint: string
  disabled?: boolean
}

const mbpsText = (mbps: number) =>
  mbps.toLocaleString(locale, { maximumSignificantDigits: 2 })

const join = (parts: unknown[]) => parts.filter(Boolean).join(', ')

/** A quality's shown name: Source is "Original" in German. */
export const qualityName = (o: Quality) =>
  o === 'Source' ? t('player.source') : o

function label(o: Quality, link: Link) {
  if (o !== 'Auto' || !(link.mbps || link.saver)) return qualityName(o)
  const pick = link.auto === 'Auto' ? '' : ` · ${qualityName(link.auto)}`
  const why = join([
    link.saver && t('player.dataSaver'),
    link.mbps && t('player.yourConnection', { mbps: mbpsText(link.mbps) }),
  ])
  return `Auto${pick} (${why})`
}

function hint(
  o: Quality,
  file: { size: Size; bitrate?: number },
  link: Link,
  debug: boolean,
) {
  const r = QUALITY[o]
  const noLimit = debug ? t('player.noLimit') : ''
  if (o === 'Raw') return t('player.rawHint')
  if (r) return debug ? `${(r.bitrate / 1e6).toLocaleString(locale)} Mbps` : ''
  if (o !== 'Source') return noLimit
  return [
    sourceHint(file.size, debug ? file.bitrate : undefined) || noLimit,
    link.mbps &&
      (file.bitrate ?? 0) > link.mbps * 1e6 &&
      t('player.fasterThanLink'),
  ]
    .filter(Boolean)
    .join(' · ')
}

/** The picker's options for the source `file` while `current` is picked. */
export function qualityOptions(
  file: { size: Size; bitrate?: number },
  current: Quality,
  link: Link,
  raw: boolean,
  compatible: boolean,
  debug: boolean,
): Option[] {
  return qualities(file.size, current, raw).map((o) => ({
    value: o,
    label: label(o, link),
    hint: hint(o, file, link, debug),
    ...(compatible &&
      (o === 'Source' || o === 'Raw') && {
        disabled: true,
        hint: t('player.offInCompatible'),
      }),
  }))
}
