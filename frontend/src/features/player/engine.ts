// HLS playback through the tunnel, for one Player effect run: probe →
// DeviceProfile (profile.ts) → PlaybackInfo → hls.js on the TranscodingUrl.
// A quality, audio track or fallback (onFailure) is a reload at the playhead:
// Jellyfin serves one HLS level per load and no switchable audio renditions.
// Some devices (webOS TV, Chrome 87) drop stream-copied video after a seek or
// resume, which is what the stuck-video fallback catches.
// Screen mode: `remote` feeds it a phone's pause/resume/seek/tracks commands;
// play/stop are the screen's. A pause holds through startup and reloads.
import Hls from 'hls.js'
import { queryClient } from '../../shared/query'
import { AppError, toAppError } from '../../shared/errors'
import { tunnelJson } from '../../shared/tunnel'
import { t } from '../../shared/i18n'
import {
  debugOn,
  diag,
  event,
  failLoads,
  run,
  watchVideo,
} from '../../shared/diag'
import { compatibleOn, dataSaverOn, quality } from '../../shared/settings'
import type { Speed } from '../../shared/speed'
import type { ProfileIn } from '../../generated/pairing'
import type { ScreenCommand, ScreenState } from '../gateways/api'
import { TUNNEL_ORIGIN } from './loader'
import * as jf from '../library/jellyfin'
import { playback } from '../library/art'
import { moveStart, newHls } from './hls'
import { watchResume } from '../library/resume'
import { subtitleTrack } from './subtitles'
import { seekTarget } from './bar'
import type { Link } from './quality'
import { autoLine, qualityLine, transcodeParams, urlAudio } from './stream'
import { closable, startAudio } from './timing'
import {
  audioCodecs,
  autoAudio,
  autoCap,
  autoQuality,
  effective,
  decision,
  describe,
  deviceProfile,
  escalates,
  onFailure,
  type Copy,
  type Failure,
  limit,
  nowPlaying,
  probe,
  rawStatus,
  type Probe,
  type Quality,
  type Size,
} from './profile'
import {
  audioTracks,
  subtitleTracks,
  TICKS_PER_SECOND,
  type Item,
} from '../library/items'

/** What the Player shows; the engine sets parts of it. */
export type View = {
  item: Item | null
  start?: number // where playback starts, seconds; set with the item
  blocked: boolean // autoplay refused: "Press play"
  err: AppError | null
  file: { size: Size; bitrate?: number }
  now?: string // what plays, for the quality picker
  link: Link
  tracks: ReturnType<typeof audioTracks> // the audio menu
  audio: string // the audio stream playing (from the URL)
  subs: ReturnType<typeof subtitleTracks> // Off + the text subtitles
  subtitle: string // the one shown
}

export const START_VIEW: View = {
  item: null,
  blocked: false,
  err: null,
  file: { size: { width: 0, height: 0 } },
  link: { auto: 'Auto' },
  tracks: [],
  audio: '',
  subs: [],
  subtitle: '-1',
}

type PlayInfo = jf.PlaybackInfo['MediaSources'][number]

/** Shows the current frame as the poster: a reload detaches the media, and
 * without it the box goes black and falls back to 300×150 until the new
 * stream's first frame (the poster also keeps the box's size). */
function freeze(v: HTMLVideoElement) {
  if (!v.videoWidth) return
  const c = document.createElement('canvas')
  c.width = v.videoWidth
  c.height = v.videoHeight
  try {
    c.getContext('2d')?.drawImage(v, 0, 0)
    v.poster = c.toDataURL('image/jpeg', 0.8)
  } catch {
    // no frame to copy: the reload just flickers
  }
}

export class Engine {
  private h: Hls | null = null
  private gone = false
  private startTicks?: number // where the page asked to start
  private resumed = false // started from a saved position
  private inits = 0 // only the latest init() goes on
  private ready = false // init() got to the first load
  // The playback's choices and what the current load plays.
  private caps?: Probe
  private compatible = compatibleOn() // read once: applies from the next playback
  private debug = debugOn()
  private escalated = false // compatible since a fallback failed
  private q = quality()
  private sub = -1 // the subtitle stream shown, -1 off
  private track?: number // audio stream; unset = Jellyfin's default
  private source?: string // Jellyfin ignores AudioStreamIndex without it
  private copy: Copy = { video: true, audio: true }
  private bitrate?: number // the source's, bps (Auto's input)
  private playing: number | null = null // the audio stream the URL asks for
  private runTicks = 0
  private held = false // paused: start() doesn't play
  private at0?: number // where the current load starts, seconds; unset until known
  private early = 0 // ±10 s pressed before that, seconds
  private framed = false // the load showed a frame: the element's time counts
  private loads = 0 // only the latest start() attaches (quick quality switches)

  private readonly tunnel: () => RTCPeerConnection // the current one: it can be replaced
  private readonly v: HTMLVideoElement
  private readonly itemId: string
  private readonly speed: () => Speed | undefined
  private readonly set: (p: Partial<View>) => void // nothing after the teardown
  private readonly close: () => void
  /** The screen's state callback, read on each emit. */
  private readonly onState: () => ((s: ScreenState) => void) | undefined
  private readonly subs: ReturnType<typeof subtitleTrack>

  constructor(d: {
    pc: () => RTCPeerConnection
    v: HTMLVideoElement
    itemId: string
    speed: () => Speed | undefined
    set: (p: Partial<View>) => void
    onState: () => ((s: ScreenState) => void) | undefined
  }) {
    this.tunnel = d.pc
    this.v = d.v
    this.itemId = d.itemId
    this.speed = d.speed
    ;({ set: this.set, close: this.close } = closable(d.set))
    this.onState = d.onState
    this.subs = subtitleTrack(d.pc, d.v, d.itemId)
  }

  /** Starts playback; returns the teardown. `remote` subscribes to a phone's
   * commands and returns the unsubscribe. */
  open(
    gatewayId: string,
    startTicks?: number,
    remote?: (apply: (c: ScreenCommand) => void) => () => void,
  ) {
    const v = this.v
    const at = Date.now()
    playback.set(gatewayId, { at })
    // A read still in flight predates this playback: drop its result.
    void queryClient.cancelQueries({ queryKey: ['tunnel', gatewayId] })
    const unremote = remote?.(this.command)
    this.startTicks = startTicks
    this.begin()
    const unwatch = watchVideo(v)
    const unresume = watchResume(
      this.tunnel,
      v,
      this.itemId,
      () => !!this.h,
      () => this.resumed,
    )
    const state = setInterval(() => this.onState() && this.emit(), 1000)
    const on: [string, () => void][] = [
      ...['play', 'pause', 'seeked', 'ended'].map(
        (e) => [e, this.changed] as [string, () => void],
      ),
      ['play', this.onPlay],
      ['loadeddata', () => (this.framed = !!this.h)],
    ]
    on.forEach(([e, f]) => v.addEventListener(e, f))
    return () => {
      this.gone = true
      this.close()
      unremote?.()
      unwatch()
      diag.playback = ''
      clearInterval(state)
      // The pages left behind refetch, after the exit save.
      playback.set(gatewayId, { at, saved: unresume() })
      void queryClient.invalidateQueries({ queryKey: ['tunnel', gatewayId] })
      on.forEach(([e, f]) => v.removeEventListener(e, f))
      this.h?.destroy()
      this.subs.close()
    }
  }

  // Startup: probe, a fresh item (the listing's resume position may be
  // stale), the audio track, then the first load.
  private begin() {
    const n = ++this.inits
    this.playEmpty()
    this.init(n).catch((e) => {
      if (n === this.inits) this.set({ err: toAppError(e) })
    })
  }

  // With no media attached the element would read paused: playing it empty lets
  // the play button, the keys and the OS buttons pause what is still loading.
  // A refused autoplay is attach()'s to report.
  private playEmpty() {
    if (this.held) return
    this.v
      .play()
      .catch(
        (e) => e.name !== 'AbortError' && event(`play while loading: ${e}`),
      ) // AbortError: a pause or the attach came first
  }

  private async init(n: number) {
    if (!Hls.isSupported()) throw new AppError('playback', t('player.noMse'))
    if (this.compatible) event('compatible mode: on')
    const caps = await probe()
    if (n !== this.inits) return
    this.caps = caps
    event(`probe: ${describe(caps)}`)
    // Stored on the gateway for its admin's paired clients list; an older
    // gateway's 404 or any failure never touches playback.
    void tunnelJson(this.tunnel(), '/streamiq/clients/profile', {
      probe: caps,
      compatible: compatibleOn(),
    } satisfies ProfileIn).catch((e) => event(`profile: not stored: ${e}`))
    deviceProfile(caps, false, this.compatible) // throws without H.264, before anything loads
    const fresh = await tunnelJson<Item>(this.tunnel(), jf.item(this.itemId))
    if (this.gone || n !== this.inits) return
    const saved = this.startTicks ?? fresh.UserData?.PlaybackPositionTicks ?? 0
    this.resumed = saved > 0
    this.runTicks = fresh.RunTimeTicks ?? 0
    this.at0 = this.target(this.at0 ?? saved / TICKS_PER_SECOND, this.early)
    this.early = 0
    this.set({
      item: fresh,
      start: this.at0,
      subs: subtitleTracks(fresh.MediaStreams, this.debug),
    })
    const ms = fresh.MediaSources?.[0]
    this.bitrate =
      ms?.Bitrate ??
      fresh.MediaStreams?.find((s) => s.Type === 'Video')?.BitRate
    const auto =
      this.compatible || this.q === 'Raw' || this.track !== undefined
        ? undefined
        : autoAudio(
            fresh.MediaStreams,
            ms?.DefaultAudioStreamIndex,
            audioCodecs(caps),
            caps.surround,
          )
    if (auto !== undefined)
      event(`audio: default not decodable, stream ${auto} instead`)
    ;({ track: this.track, source: this.source } = startAudio(
      this.track,
      auto,
      ms?.Id,
    ))
    this.ready = true
    await this.start(caps)
  }

  // Media loaded: else (starting, reloading) the element says paused.
  private live = () => !!this.h && this.v.readyState > 0
  private now = () => (this.framed ? this.v.currentTime : (this.at0 ?? 0))

  private target = (from: number, by: number) =>
    seekTarget(
      from,
      by,
      this.runTicks / TICKS_PER_SECOND || this.v.duration || Infinity,
    )

  /** Seeks to t seconds; before the load's first frame, moves where it starts.
   * Returns the clock's time, unset while View.start is it. */
  seek = (t: number) => {
    const { h, v } = this
    if (this.framed) return (v.currentTime = t)
    this.at0 = t
    this.early = 0 // t is absolute
    if (this.ready) this.set({ start: t })
    if (h && v.readyState) v.currentTime = t
    else if (h) moveStart(h, t)
  }

  /** ±10 s: from the playhead, or from where the load starts. */
  seekBy = (d: number) => {
    if (this.at0 !== undefined) return this.seek(this.target(this.now(), d))
    this.early += d // init() adds it to the saved position
  }

  /** The TV's own pause or play: the element forgets it when a load attaches. */
  hold = (paused: boolean) => {
    this.held = paused
  }

  private emit = () =>
    this.onState()?.({
      itemId: this.itemId,
      positionTicks: Math.floor(this.now() * TICKS_PER_SECOND),
      durationTicks: this.runTicks,
      paused: this.live() ? this.v.paused : this.held,
      audio: this.track ?? this.playing, // the requested one, like the subtitle
      subtitle: this.sub,
    })

  // Before the item is known the state has no duration: the phone's seek bar
  // would be empty. The 1 s interval still says the screen is alive.
  private changed = () => {
    if (this.at0 !== undefined) this.emit()
  }

  // Loads the stream at at0; called again by reload().
  private async start(caps: Probe) {
    const load = ++this.loads
    const q = this.q
    const mbps = await (q === 'Auto'
      ? this.speed()?.auto(3000)
      : this.speed()?.known())
    if (this.gone || load !== this.loads) return
    const saver = dataSaverOn() // caps Auto only (effective)
    const bitrate = this.bitrate
    const eff = effective(q, mbps, bitrate, saver)
    const cap = q === 'Auto' ? autoCap(mbps) : undefined
    // Auto's pick, also while a rung is picked.
    this.set({ link: { mbps, auto: autoQuality(mbps, bitrate, saver), saver } })
    if (q === 'Auto' && (mbps || saver))
      event(
        autoLine({
          mbps,
          fresh: this.speed()?.fresh(),
          cap,
          bitrate,
          saver,
          eff,
        }),
      )
    const max = limit(eff, this.compatible)
    event(qualityLine(q, max, cap))
    // Raw: always full copy, even after an earlier fallback.
    const raw = eff === 'Raw' && !this.compatible // the picker after an escalation
    const allow: Copy = raw ? { video: true, audio: true } : this.copy
    // A new PlaySessionId each time, so Jellyfin starts a new job for new params.
    const info = await tunnelJson<jf.PlaybackInfo>(
      this.tunnel(),
      jf.playbackInfo(this.itemId),
      {
        DeviceProfile: deviceProfile(
          caps,
          !allow.audio,
          this.compatible,
          eff,
          cap,
        ),
        EnableDirectPlay: false,
        EnableDirectStream: false,
        AllowVideoStreamCopy: allow.video,
        AllowAudioStreamCopy: allow.audio,
        ...(!allow.audio && { MaxAudioChannels: 2 }),
        // None in the stream: else Jellyfin picks a default/forced one and,
        // image subtitles being Encode-only here, burns it in. Ours: <track>.
        SubtitleStreamIndex: -1,
        ...(this.track !== undefined && {
          AudioStreamIndex: this.track,
          MediaSourceId: this.source,
        }),
      },
    )
    if (this.gone || load !== this.loads) return
    const src = info.MediaSources[0]
    const url = src?.TranscodingUrl
    if (!src || !url)
      throw new AppError(
        'playback',
        t('player.noStream', { code: info.ErrorCode ?? 'no TranscodingUrl' }),
      )
    this.attach(load, src, { url, raw, limited: !!max, cap })
  }

  // Plays the load's TranscodingUrl: final params, the picker's state, hls.js.
  private attach(
    load: number,
    src: PlayInfo,
    o: { url: string; raw: boolean; limited: boolean; cap?: number },
  ) {
    const [path, query] = o.url.split('?')
    const params = new URLSearchParams(query)
    // Raw: no bitrate cap at all. Jellyfin transcodes a source of unknown
    // bitrate whenever VideoBitrate is set.
    if (o.raw) params.delete('VideoBitrate')
    const d = decision(`?${params}`, src.MediaStreams)
    event(`jellyfin: ${d.text}`)
    const sv = src.MediaStreams.find((s) => s.Type === 'Video')
    const size = { width: sv?.Width ?? 0, height: sv?.Height ?? 0 }
    this.bitrate = src.Bitrate ?? sv?.BitRate
    this.source = src.Id
    this.playing = urlAudio(params)
    this.set({
      file: { size, bitrate: this.bitrate },
      tracks: audioTracks(src.MediaStreams, this.debug),
      audio: params.get('AudioStreamIndex') ?? '',
    })
    this.emit()
    transcodeParams(params, d.videoCopy, o.limited, o.cap)
    diag.playback = `item ${this.itemId} · video ${sv?.Codec ?? '?'} ${size.width}x${size.height} · quality ${this.q} · ${d.videoCopy ? 'remux' : `transcode to ≤${params.get('MaxHeight') ?? '?'}p ${params.get('VideoBitrate')} bps`} (${d.text})`
    if (!d.videoCopy)
      event(
        `transcode to ≤${params.get('MaxHeight') ?? '?'}p, ${params.get('VideoBitrate')} bps`,
      )
    this.set({
      now:
        o.raw && d.videoCopy
          ? rawStatus(d.codecs)
          : nowPlaying(d.videoCopy, params, size, this.debug),
    })
    const forced = load <= failLoads() // debug: ?fail=<n>
    this.h = newHls(this.tunnel(), this.v, {
      startPosition: this.at0 ?? 0,
      // Stream copy, or a transcode after a fallback (may escalate or fail).
      watch:
        d.videoCopy ||
        this.escalated ||
        escalates(this.copy, this.compatible) ||
        forced,
      forced,
      failed: this.failure(o.raw, d.codecs),
    })
    this.h.attachMedia(this.v)
    this.h.loadSource(`${TUNNEL_ORIGIN}${path}?${params}`)
    // Autoplay is blocked without a user gesture (deep link / reload): the
    // control bar stays up with Play focused, one Enter/tap starts it.
    if (!this.held) this.v.play().catch(this.refused)
  }

  // One load's failure handler: the fallback chain decides (onFailure), this
  // carries it out.
  private failure(raw: boolean, codecs: string) {
    let over = false // the chain ended in an error: this load is done
    return (f: Failure) => {
      if (over) return
      const { copy, compatible, escalated } = this
      const n = onFailure(f, { raw, copy, compatible, escalated })
      if (!n) return
      if ('reload' in n) {
        if (n.escalate) this.compatible = this.escalated = true
        return this.reload(n.reload, n.less)
      }
      // Stop fetching over the tunnel (and Jellyfin transcoding); keeps the
      // buffered picture. A reload (another quality) starts a fresh load.
      over = true
      this.h?.stopLoad()
      event('load stopped: playback error')
      const msg =
        'raw' in n // Raw: say what the device could not play
          ? t('player.rawError', { codecs })
          : n.message
      // The only way on is a reload: keep the report now.
      run.fatal('raw' in n ? 'playback error (Raw)' : n.error, Date.now())
      this.set({ err: new AppError('playback', msg) })
    }
  }

  private refused = (e: Error) => {
    if (e.name === 'AbortError') return // a pause or a reload came first
    event(`autoplay blocked: ${e.name}`)
    this.set({ blocked: true })
  }

  /** The tunnel was replaced (a network change): the next load goes
   * over the new one, at the playhead, with the same choices. Before the first
   * load there is no playhead yet: the startup runs again. */
  reconnect() {
    if (this.ready) return this.reload('reconnected')
    event('reconnected while starting')
    this.set({ err: null })
    this.begin()
  }

  // Restarts at the playhead: with less stream copy (the fallbacks), another
  // quality or audio track. Keeps the other choices.
  private reload(why: string, less: Partial<Copy> = {}) {
    const caps = this.caps
    if (!caps || !this.ready) return // still starting: the first load picks it up
    const t = (this.at0 = this.now())
    this.framed = false
    if (this.live()) this.held = this.v.paused // else keep: a reload in flight paused it
    event(`${why} @${t.toFixed(1)}`)
    this.set({ err: null }) // a new load: e.g. Raw failed, another quality picked
    this.copy = { ...this.copy, ...less }
    freeze(this.v)
    const old = this.h
    this.h = null // no position reports while the media detaches
    old?.destroy()
    this.playEmpty()
    this.start(caps).catch((e) => this.set({ err: toAppError(e) }))
  }

  pickQuality(next: Quality) {
    this.q = next
    this.reload(`quality: switch to ${next}`)
  }

  pickAudio(index: number) {
    this.track = index
    this.reload(`audio: switch to stream ${index}`)
  }

  pickSub(index: number) {
    this.sub = index
    event(`subtitles: ${index < 0 ? 'off' : `stream ${index}`}`)
    this.emit()
    this.subs.show(index, this.source)
  }

  // A phone's command (screen mode), applied like the TV's own controls.
  private command = (c: ScreenCommand) => {
    const v = this.v
    if (c.type === 'pause') {
      this.held = true
      v.pause()
      this.emit()
    } else if (c.type === 'resume') {
      this.held = false
      v.play().catch(this.refused)
    } else if (c.type === 'seek') {
      this.seek(c.ticks / TICKS_PER_SECOND)
    } else if (c.type === 'tracks') {
      if (c.audio !== undefined) {
        this.set({ audio: String(c.audio) })
        this.pickAudio(c.audio)
      }
      if (c.subtitle !== undefined) {
        this.set({ subtitle: String(c.subtitle) })
        this.pickSub(c.subtitle)
      }
    }
  }

  private onPlay = () => {
    this.held = false
    this.set({ blocked: false })
  }
}
