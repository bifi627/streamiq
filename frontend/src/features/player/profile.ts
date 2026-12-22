/// <reference lib="dom" /> -- probe() is DOM; node --test imports the rest
// Client capability probe → Jellyfin DeviceProfile. Jellyfin decides
// per playback, from this profile, whether video is remuxed or transcoded and
// whether audio is copied; it says why in TranscodeReasons. Re-probed at each
// playback start (milliseconds), which also stores it on the gateway for the
// admin's paired clients list. TVs over-report, so the
// player keeps its runtime fallbacks. mediaCapabilities.decodingInfo then
// trims each video codec to what decodes smoothly. Pure except probe().

import type { Probe } from '../../generated/pairing'
import { locale, t } from '../../shared/i18n.ts'

/** hd = at most 1080p: 2160p is not smooth (decodingInfo) */
type Hd = { hd?: boolean }
export type { Probe }

const H264 = { high: '64', main: '4D', baseline: '42' }
const H264_LEVELS = [52, 51, 50, 42, 41, 40, 32, 31, 30]
const HEVC_LEVELS = [186, 183, 180, 156, 153, 150, 123, 120, 93]
const AUDIO: Record<string, string> = {
  aac: 'mp4a.40.2',
  ac3: 'ac-3',
  eac3: 'ec-3',
  opus: 'opus',
  flac: 'flac',
}

type Info = { supported: boolean; smooth: boolean }

/** A codec's entry from decodingInfo at 1080p and 2160p: dropped when
 * 1080p is not supported, capped at 1080p when 2160p is not smooth. No answer
 * (no mediaCapabilities, or it threw) = unchanged. keep = never drop (H.264:
 * the transcode target, without it nothing plays). */
export function fit<T extends object>(
  c: T | null,
  hd?: Info,
  uhd?: Info,
  keep = false,
): (T & Hd) | null {
  if (!c || !hd || !uhd) return c
  if (!hd.supported && !keep) return null
  return { ...c, hd: !uhd.smooth }
}

/** Asks this browser what it can decode via MSE. Works on Chrome 87. */
export async function probe(): Promise<Probe> {
  const ok = (codecs: string, kind = 'video') =>
    MediaSource.isTypeSupported(`${kind}/mp4; codecs="${codecs}"`)
  const profiles = Object.entries(H264)
    .filter(([, p]) => ok(`avc1.${p}0028`)) // level 4.0
    .map(([name]) => name)
  if (profiles.includes('baseline')) profiles.push('constrained baseline')
  const top = profiles.includes('high')
    ? '64'
    : profiles.includes('main')
      ? '4D'
      : '42'
  const h264Level = H264_LEVELS.find((l) =>
    ok(`avc1.${top}00${l.toString(16)}`),
  )
  const hevcLevel = HEVC_LEVELS.find((l) => ok(`hvc1.1.6.L${l}.B0`))
  const info = async (codecs: string, height: number, bitrate: number) => {
    try {
      return await navigator.mediaCapabilities.decodingInfo({
        type: 'media-source',
        video: {
          contentType: `video/mp4; codecs="${codecs}"`,
          width: (height * 16) / 9,
          height,
          bitrate,
          framerate: 30,
        },
      })
    } catch {
      return undefined // no mediaCapabilities: isTypeSupported alone
    }
  }
  // 30 fps at 10 / 40 Mbps: a typical 1080p / 4K source. One codec string per
  // codec, at both sizes: its top probed level (AV1: 5.0, 4K) and bit depth.
  const smooth = async <T extends object>(
    c: T | null,
    codecs: string,
    keep = false,
  ) => {
    if (!c) return c
    const [hd, uhd] = await Promise.all([
      info(codecs, 1080, 10e6),
      info(codecs, 2160, 40e6),
    ])
    return fit(c, hd, uhd, keep)
  }
  let surround = false
  try {
    surround = (
      await navigator.mediaCapabilities.decodingInfo({
        type: 'media-source',
        audio: {
          contentType: `audio/mp4; codecs="${AUDIO.aac}"`,
          channels: '6',
          bitrate: 384_000,
          samplerate: 48_000,
        },
      })
    ).supported
  } catch {
    // no mediaCapabilities: stay stereo
  }
  const hevc10 = ok('hvc1.2.4.L153.B0')
  const av10 = ok('av01.0.08M.10')
  const [h264, hevc, av1] = await Promise.all([
    smooth(
      profiles.length && h264Level ? { profiles, level: h264Level } : null,
      `avc1.${top}00${h264Level?.toString(16)}`,
      true,
    ),
    smooth(
      hevcLevel ? { level: hevcLevel, main10: hevc10 } : null,
      hevc10 ? `hvc1.2.4.L${hevcLevel}.B0` : `hvc1.1.6.L${hevcLevel}.B0`,
    ),
    smooth(
      ok('av01.0.08M.08') ? { main10: av10 } : null,
      av10 ? 'av01.0.12M.10' : 'av01.0.12M.08',
    ),
  ])
  // fMP4 (HEVC/AV1 clients, see deviceProfile) plays from one muxed
  // audiovideo SourceBuffer: audio must pass muxed with every video codec it
  // can sit beside (webOS: audio/mp4 ac-3 yes, video/mp4 avc1+ac-3 no). .ts
  // transmuxes into separate buffers, so there audio alone is the right test.
  const muxed = [
    'avc1.42E01E',
    hevc && 'hvc1.1.6.L93.B0',
    av1 && 'av01.0.08M.08',
  ].filter(Boolean)
  return {
    h264,
    hevc,
    av1,
    audio: Object.keys(AUDIO).filter((c) =>
      hevc || av1
        ? muxed.every((v) => ok(`${v},${AUDIO[c]}`))
        : ok(AUDIO[c], 'audio'),
    ),
    surround,
  }
}

const hd = (c: Hd) => (c.hd ? ' ≤1080p' : '')
export const describe = (p: Probe) =>
  [
    `h264 ${p.h264 ? `${p.h264.profiles.join('/')} L${p.h264.level / 10}${hd(p.h264)}` : 'no'}`,
    `hevc ${p.hevc ? `L${p.hevc.level / 30}${p.hevc.main10 ? ' 10bit' : ''}${hd(p.hevc)}` : 'no'}`,
    `av1 ${p.av1 ? (p.av1.main10 ? '10bit' : '8bit') + hd(p.av1) : 'no'}`,
    `audio ${p.audio.join(',') || 'none'}`,
    p.surround ? '5.1' : 'stereo',
  ].join(' · ')

// Jellyfin plays only these audio codecs in HLS .ts (StreamBuilder).
const TS_AUDIO = ['aac', 'ac3', 'eac3', 'mp3']

// Auto's ceiling (≈ jellyfin-web's), so sources remux at any realistic bitrate.
const MAX_BITRATE = 120_000_000

/** Quality picker. Source = no limit: the original plays unless the device can't
 * take it. Raw (a setting) = no limit, no probe: every codec Jellyfin can put in
 * fMP4 is copied, unchecked. Auto = Source or a rung from the measured link
 * (autoQuality). The rungs cap MaxStreamingBitrate and size: Jellyfin remuxes a
 * source within them, transcodes a larger one down. Least to most restrictive. */
export const QUALITY = {
  Auto: null,
  Source: null,
  Raw: null,
  '1080p': { bitrate: 8_000_000, width: 1920, height: 1080 },
  '720p': { bitrate: 4_000_000, width: 1280, height: 720 },
  '480p': { bitrate: 1_500_000, width: 854, height: 480 },
}
export type Quality = keyof typeof QUALITY
export const QUALITIES = Object.keys(QUALITY) as Quality[]

/** The middle value (the first burst reads low: the data channel ramps up). */
export const median = (xs: number[]) =>
  [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]

/** Bytes for a throughput burst lasting ~2 s at `mbps`: long enough
 * to read past the ramp-up, within 1 MiB and the gateway's 16 MiB cap. */
export const burstSize = (mbps: number) =>
  Math.round(Math.min(16 << 20, Math.max(1 << 20, mbps * 2.5e5)))

/** Auto's MaxStreamingBitrate cap: 70 % of the measured gateway →
 * client Mbps, in bps. No measurement = no cap. */
export const autoCap = (mbps?: number) =>
  mbps ? Math.round(mbps * 7e5) : undefined

/** Auto's pick from the measurement: no limit without one, or for a source
 * (bps) under the cap (it remuxes unchanged); else the highest rung under the
 * cap, at least 480p (deviceProfile still caps that at autoCap). An unknown
 * source bitrate gets the rung (Jellyfin knows it, we may not). Data
 * saver: always 480p, the lowest rung. */
export function autoQuality(
  mbps?: number,
  bitrate?: number,
  saver = false,
): Quality {
  if (saver) return '480p'
  const cap = autoCap(mbps)
  if (!cap || (bitrate && bitrate <= cap)) return 'Auto'
  return (
    (['1080p', '720p'] as const).find((r) => QUALITY[r].bitrate <= cap) ??
    '480p'
  )
}

/** The quality a load plays: Auto's pick (autoQuality), else the one picked
 * by hand, which data saver doesn't touch. */
export const effective = (
  q: Quality,
  mbps?: number,
  bitrate?: number,
  saver = false,
): Quality => (q === 'Auto' ? autoQuality(mbps, bitrate, saver) : q)

/** Data saver: the stored choice, or for 'auto' the browser's hint
 * (Network Information API, Chromium only: missing = off). */
export type SaverMode = 'auto' | 'on' | 'off'
export const saverOn = (
  mode: SaverMode,
  conn?: { saveData?: boolean; type?: string },
) =>
  mode === 'auto'
    ? !!conn?.saveData || conn?.type === 'cellular'
    : mode === 'on'

/** A stored value as a Quality; invalid or missing = Auto. */
export const toQuality = (v: unknown): Quality =>
  QUALITIES.includes(v as Quality) ? (v as Quality) : 'Auto'

/** Whether a failure escalates to the compatible profile: only after
 * a fallback already turned some stream copy off, and not when compatible
 * mode is on. The caller excludes Raw (no fallbacks). */
export const escalates = (copy: Copy, compatible: boolean) =>
  !compatible && !(copy.video && copy.audio)

/** What a load may stream-copy; the fallbacks turn these off. */
export type Copy = { video: boolean; audio: boolean }

/** A playback failure: an hls.js error (media = MEDIA_ERROR; audio = it names
 * the audio buffer or codec) or 'stuck' (video appends stopped covering the
 * playhead). */
export type Failure =
  { media: boolean; fatal: boolean; audio: boolean; details: string } | 'stuck'

/** The load's state a failure is judged in. */
export type Playing = {
  raw: boolean // Raw this load: no fallbacks
  copy: Copy
  compatible: boolean
  escalated: boolean // compatible since a fallback failed
}

/** What a failure does: reload with less stream copy (`escalate`: in the
 * compatible profile), an error (`error` for the log, `message` for the
 * screen), the Raw error (the Player names the source codecs), or nothing
 * (null: not fatal). */
export type Next =
  | { reload: string; less: Partial<Copy>; escalate?: true }
  | { error: string; message: string }
  | { raw: true }
  | null

/** The fallback chain: stuck video → video transcode,
 * an audio error → stereo AAC, a failure after one of those → the compatible
 * profile once, a failure after that → the error. Raw never falls back. */
export function onFailure(f: Failure, s: Playing): Next {
  if (f === 'stuck')
    return s.raw
      ? { raw: true }
      : fallback('fallback: video transcode', s, { video: false })
  if (s.raw && f.media && (f.fatal || f.audio)) return { raw: true }
  if (s.copy.audio && f.audio && f.media)
    return fallback('fallback: stereo AAC', s, { audio: false })
  if (f.fatal && f.media) return fallback(f.details, s)
  return f.fatal ? failed(f.details, false) : null
}

// The error: the log line stays English (diagnostics); the hls.js details
// (no details: a fallback failed) stay as they come in the sentence too.
function failed(details: string | undefined, compat: boolean) {
  const even = compat ? ' (even in compatible mode)' : ''
  return {
    error: `${details ? `playback error: ${details}` : 'Playback failed'}${even}`,
    message: details
      ? t(compat ? 'player.errorCompat' : 'player.error', { details })
      : t('player.failedCompat'),
  }
}

// With `less`: the next fallback (why: its log line), else the compatible
// profile once, else the error. Without it (why: the hls.js details) only a
// fallback-to-be escalates.
function fallback(why: string, s: Playing, less?: Partial<Copy>): Next {
  if (s.escalated) return failed(less ? undefined : why, true)
  if (!escalates(s.copy, s.compatible))
    return less ? { reload: why, less } : failed(why, false)
  return {
    reload: `fallback: compatible (after ${less ? why : `playback error: ${why}`})`,
    less: { video: false, audio: false },
    escalate: true,
  }
}

/** The limit in effect: the quality's, but at most 1080p in compatible
 * mode. null = no limit. */
export const limit = (quality: Quality, compatible = false) =>
  QUALITY[compatible && !QUALITY[quality] ? '1080p' : quality]

/** The source's video size; 0 = unknown. */
export type Size = { width: number; height: number }

/** The picker's options for a source: a rung that would not scale it down is
 * hidden (Jellyfin never upscales), unless it is the current choice. Unknown
 * size = all. Raw only with its setting on. */
export const qualities = (src: Size, current: Quality, raw = false) =>
  QUALITIES.filter((o) => {
    const r = QUALITY[o]
    if (o === 'Raw') return raw
    return (
      !r ||
      o === current ||
      !src.height ||
      r.height < src.height ||
      r.width < src.width
    )
  })

const NAMES: [number, number, string][] = [
  [3840, 2160, '4K'],
  [2560, 1440, '1440p'],
  [1920, 1080, '1080p'],
  [1280, 720, '720p'],
  [854, 480, '480p'],
]
/** A video size by its usual name: 3840x1600 (scope) is 4K, 640x360 is 360p.
 * 5 % slack for crops (1916x1076); portrait by its short side. */
export function sizeName({ width, height }: Size) {
  const [long, short] = [Math.max(width, height), Math.min(width, height)]
  return (
    NAMES.find(([w, h]) => long >= w * 0.95 || short >= h * 0.95)?.[2] ??
    `${short}p`
  )
}

/** "4K, 40 Mbps" for the Source option; parts that are unknown are left out. */
export const sourceHint = (src: Size, bitrate?: number) =>
  [
    src.height && sizeName(src),
    bitrate &&
      `${(bitrate / 1e6).toLocaleString(locale, { maximumFractionDigits: 1 })} Mbps`,
  ]
    .filter(Boolean)
    .join(', ')

/** What plays, for the picker: the original, or the transcode's size from the
 * final TranscodingUrl params (Jellyfin keeps the aspect within MaxWidth/
 * MaxHeight and never upscales). Outside debug mode a transcode is its size only. */
export function nowPlaying(
  videoCopy: boolean,
  params: URLSearchParams,
  src: Size,
  debug: boolean,
) {
  if (videoCopy)
    return src.height
      ? t(debug ? 'player.originalSize' : 'player.sizeOriginal', {
          size: sizeName(src),
        })
      : t('player.original')
  const num = (k: string) => Number(params.get(k) ?? Infinity)
  const scale = Math.min(
    1,
    num('MaxHeight') / src.height,
    num('MaxWidth') / src.width,
  )
  const size =
    src.height &&
    sizeName({
      width: Math.round(src.width * scale),
      height: Math.round(src.height * scale),
    })
  if (!debug) return size || ''
  return size ? t('player.transcodedTo', { size }) : t('player.transcoded')
}

// Raw: every codec Jellyfin copies into fMP4 HLS (it drops
// vp8/mpeg2/vc1 itself). AudioCodec ends up in the master.m3u8 URL, which
// Jellyfin rejects above 40 chars, so this is not "everything". Int32 max:
// anything larger is a 400.
const RAW_VIDEO = 'h264,hevc,av1,vp9'
const RAW_AUDIO = 'aac,ac3,eac3,dts,truehd,flac,opus,mp3'

/** The status for Raw: the original streams, unchecked. */
export const rawStatus = (codecs: string) => t('player.rawStatus', { codecs })

/** The audio codecs the profile copies (not Raw, not the stereo fallback):
 * the probed ones, in .ts only those Jellyfin puts there. */
export const audioCodecs = (p: Probe) =>
  p.audio.filter((c) => p.hevc || p.av1 || TS_AUDIO.includes(c))

/** The audio track to ask for when the user picked none: undefined =
 * Jellyfin's default (def = its stream index) plays, because this device
 * decodes it (codecs = audioCodecs) or no other track is eligible (Jellyfin
 * transcodes it). Eligible: the default's language, at least the
 * channels the device outputs of it (min(default's, 6 or 2)), not commentary
 * or audio description (title only: Jellyfin has no flag). The first wins. */
export function autoAudio(
  streams: Stream[] = [],
  def: number | undefined,
  codecs: string[],
  surround: boolean,
) {
  const audio = streams.filter((s) => s.Type === 'Audio')
  const d = audio.find((s) => s.Index === def) ?? audio[0]
  const ok = (s: Stream) => codecs.includes(s.Codec?.toLowerCase() ?? '')
  if (!d || ok(d)) return undefined
  const lang = (s: Stream) => s.Language ?? 'und'
  const need = Math.min(d.Channels ?? 2, surround ? 6 : 2)
  return audio.find(
    (s) =>
      ok(s) &&
      lang(s) === lang(d) &&
      (s.Channels ?? 0) >= need &&
      !/commentary|description/i.test(s.Title ?? ''),
  )?.Index
}

/** The DeviceProfile for PlaybackInfo. stereo = the audio fallback: AAC 2.0
 * only. compatible = the most restrictive profile: H.264 only, stereo
 * AAC, .ts, at most 1080p / 8 Mbps. quality = the picker's limit; Raw
 * ignores the probe and every other argument. cap = Auto's bitrate cap
 * (bps). Throws when there is no H.264 (the one transcode target). */
export function deviceProfile(
  probed: Probe,
  stereo = false,
  compatible = false,
  quality: Quality = 'Auto',
  cap = Infinity,
) {
  if (quality === 'Raw' && !compatible)
    return {
      MaxStreamingBitrate: 2_147_483_647,
      DirectPlayProfiles: [],
      TranscodingProfiles: [
        {
          Type: 'Video',
          Context: 'Streaming',
          Protocol: 'hls',
          Container: 'mp4',
          VideoCodec: RAW_VIDEO,
          AudioCodec: RAW_AUDIO,
          MaxAudioChannels: '8',
          BreakOnNonKeyFrames: false,
        },
      ],
      CodecProfiles: [],
      SubtitleProfiles: [{ Format: 'vtt', Method: 'External' }],
    }
  const max = limit(quality, compatible)
  const p: Probe = compatible
    ? { ...probed, hevc: null, av1: null, audio: ['aac'], surround: false }
    : probed
  if (!p.h264) throw new Error("this browser can't play H.264")
  // hls.js plays HEVC/AV1 only from fMP4; .ts stays the proven (webOS) path.
  const fmp4 = !!(p.hevc || p.av1)
  const video = [p.hevc && 'hevc', p.av1 && 'av1', 'h264'].filter(Boolean)
  // aac first: it is what Jellyfin transcodes to.
  const audio = stereo ? ['aac'] : audioCodecs(p)
  const cond = (
    Property: string,
    Condition: string,
    Value: string | number,
  ) => ({
    Property,
    Condition,
    Value: String(Value),
    IsRequired: false,
  })
  const sdr = cond('VideoRangeType', 'EqualsAny', 'SDR') // HDR transcodes (tone-mapped)
  const depth = (main10?: boolean) =>
    cond('VideoBitDepth', 'LessThanEqual', main10 ? 10 : 8)
  // On every codec: the limit holds for a remux too (above it, transcode). A
  // codec not smooth at 2160p is capped at 1080p (every rung is ≤ that).
  const size = (c: Hd) => {
    const m = max ?? (c.hd ? QUALITY['1080p'] : null)
    return m
      ? [
          cond('Width', 'LessThanEqual', m.width),
          cond('Height', 'LessThanEqual', m.height),
        ]
      : []
  }
  return {
    MaxStreamingBitrate: Math.min(max?.bitrate ?? MAX_BITRATE, cap),
    DirectPlayProfiles: [], // always HLS over the tunnel
    TranscodingProfiles: [
      {
        Type: 'Video',
        Context: 'Streaming',
        Protocol: 'hls',
        Container: fmp4 ? 'mp4' : 'ts',
        VideoCodec: video.join(','),
        AudioCodec: audio.join(','),
        MaxAudioChannels: String(p.surround && !stereo ? 6 : 2),
        BreakOnNonKeyFrames: false,
      },
    ],
    CodecProfiles: [
      {
        Type: 'Video',
        Codec: 'h264',
        Conditions: [
          sdr,
          depth(),
          cond('VideoProfile', 'EqualsAny', p.h264.profiles.join('|')),
          cond('VideoLevel', 'LessThanEqual', p.h264.level),
          ...size(p.h264),
        ],
      },
      ...(p.hevc
        ? [
            {
              Type: 'Video',
              Codec: 'hevc',
              Conditions: [
                sdr,
                depth(p.hevc.main10),
                cond('VideoLevel', 'LessThanEqual', p.hevc.level),
                ...size(p.hevc),
              ],
            },
          ]
        : []),
      ...(p.av1
        ? [
            {
              Type: 'Video',
              Codec: 'av1',
              Conditions: [sdr, depth(p.av1.main10), ...size(p.av1)],
            },
          ]
        : []),
    ],
    SubtitleProfiles: [{ Format: 'vtt', Method: 'External' }], // text subs: the player fetches Stream.vtt
  }
}

type Stream = {
  Index: number
  Type: string
  Codec?: string
  Channels?: number
  Width?: number
  Height?: number
  BitRate?: number
  Language?: string
  Title?: string
}

/** What Jellyfin will do with a TranscodingUrl, from its params (mirrors
 * EncodingHelper.CanStreamCopy*): video remux/transcode, audio copy/transcode,
 * and the TranscodeReasons. A quality limit puts MaxWidth/MaxHeight/
 * VideoBitrate in the URL but no reason, so `over` says which one it is. */
export function decision(url: string, streams: Stream[]) {
  const q = new URLSearchParams(url.split('?')[1])
  const has = (list: string | null, c?: string) =>
    !!c && (list ?? '').toLowerCase().split(',').includes(c.toLowerCase())
  const reasons = q.get('TranscodeReasons') ?? ''
  const v = streams.find((s) => s.Type === 'Video')
  const a = streams.find(
    (s) => s.Type === 'Audio' && String(s.Index) === q.get('AudioStreamIndex'),
  )
  const num = (k: string) => Number(q.get(k) ?? Infinity)
  const over = [
    (v?.Width ?? 0) > num('MaxWidth') && 'width',
    (v?.Height ?? 0) > num('MaxHeight') && 'height',
    // Jellyfin transcodes a source of unknown bitrate when one is set.
    (v?.BitRate ?? Infinity) > num('VideoBitrate') && 'bitrate',
  ].filter(Boolean)
  const videoCopy =
    !over.length &&
    q.get('allowVideoStreamCopy') !== 'false' &&
    has(q.get('VideoCodec'), v?.Codec) &&
    !/Video|ContainerBitrate|Interlaced|Anamorphic|RefFrames/.test(reasons)
  const audioCopy =
    q.get('allowAudioStreamCopy') !== 'false' &&
    has(q.get('AudioCodec'), a?.Codec) &&
    (a?.Channels ?? 0) <= Number(q.get('TranscodingMaxAudioChannels') ?? 99)
  const up = (c?: string) => c?.toUpperCase() ?? '?'
  return {
    videoCopy,
    audioCopy,
    reasons,
    /** "HEVC + DTS": the source codecs that play */
    codecs: `${up(v?.Codec)} + ${up(a?.Codec)}`,
    text: `video ${videoCopy ? 'remux' : 'transcode'} (${v?.Codec ?? '?'}) · audio ${audioCopy ? 'copy' : 'transcode'} (${a?.Codec ?? '?'} ${a?.Channels ?? '?'}ch, stream ${a?.Index ?? '?'}) · reasons ${reasons || 'none'}${over.length ? ` · over limit: ${over.join(',')} (${v?.Width}x${v?.Height}, ${v?.BitRate ?? '?'} bps)` : ''}`,
  }
}
