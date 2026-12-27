// Own control bar over <video>: one UI for TV remote (D-pad), touch,
// mouse and keyboard. Key model (decided in keyAction(), keys.ts; onKey(),
// handlers.ts, only reads the DOM and runs the result):
// - Focus outside the bar (bar hidden, or shown by a pointer/seek key):
//   ←/→ seek ±10 s, Enter/Space play-pause, ↑/↓ focus play/pause.
// - Focus inside the bar: ←/→ move focus within a row (on the seek bar: seek),
//   ↑/↓ switch rows, no wrap (on volume: ±10 %; down from the last row:
//   the diagnostics dock, if it's on).
// - Back (Escape, webOS 461/GoBack): in the popover goes up one page, then
//   closes it; else hides the bar if shown, else exits.
// - With Ctrl, Cmd or Alt held a key is the browser's (Ctrl+F find, …); held
//   down, a toggle (F, M, K, Enter/Space) fires once, arrows repeat.
// - F fullscreen, M mute, K play-pause, anywhere (the popover too). Any key
//   the player takes / mouse move shows the bar; it hides after HIDE_MS
//   (playing or paused; it stays while autoplay is blocked, a `notice` shows
//   or the settings popover is open: with the first two, Back exits at once).
// - Mouse (and Magic Remote pointer) on the picture: click play-pause, double
//   click fullscreen. Touch: tap toggles the bar.
// - Settings: the gear opens a popover over the picture: a main
//   page with one row per setting (name + current value), each opening its
//   options page. The gear opens it on its first row; Back from an options
//   page lands on the setting just left. ↑/↓ move, Enter opens / picks (and
//   closes), Back goes up one page, then closes. A click outside closes it.
//   One button for every setting, so the bar stays one row on a phone and
//   the remote model stays ↑/↓ + Enter.
// - Overlay: the bar covers the picture (clicks pass through its gaps);
//   its top row (Back unless `inline`, then `top`: title, privacy badge) is one
//   more row for ↑/↓, after the button row; none when both are absent.
//   `notice` (an error over the picture) is a row between them.
// - `inline` (on the detail page): no Back button. With focus on the page
//   body, only F/M/K and ←/→ seek are the player's; every other key (Space,
//   ↑/↓, Escape, …) is the page's. Focus inside the player, or fullscreen:
//   all of the above.
// - `onNext` adds "Next episode" before the gear, in the last 3 min (next.ts).
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react'
import { barTime, summary, tap } from './bar'
import {
  loadVol,
  makeUi,
  onKey,
  setVol,
  type Page,
  type Refs,
  type Ui,
} from './handlers'
import { clock } from '../library/items'
import { useSharedBar } from '../library/poll'
import { SKIP } from './keys'
import { nextButton } from './next'
import './Player.css'
import { ICON } from './icons'
import { t } from '../../shared/i18n'
import type { Meta } from './mediaSession'
import { useMediaSession } from './useMediaSession'

export const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d={d} />
  </svg>
)

/** A slider's filled part (Player.css paints it; Chrome 87: no accent-color). */
const fill = (x: number) =>
  ({ '--p': `${Math.min(1, Math.max(0, x)) * 100}%` }) as CSSProperties

/** One entry of the settings menu (quality, audio, subtitles), or an action
 *  (`act`: runs on the main page, the menu stays open, `status` says how it went). */
export type Setting = {
  name: string
  value: string
  options: { value: string; label: string; hint?: string; disabled?: boolean }[]
  /** What is in effect, shown next to the value (e.g. "Original 4K"). */
  status?: string
  pick: (value: string) => void
  act?: () => void
}

/** The seek bar's time in whole seconds, from the video while the bar is up
 *  (barTime); read once when it shows. Until the first frame: `start`. */
function useTime(
  video: RefObject<HTMLVideoElement | null>,
  visible: boolean,
  start?: number,
) {
  const [time, setTime] = useState<number>()
  useEffect(() => {
    const v = video.current
    if (!v) return
    // null leaves the bar: hidden, or no frame yet (a reload reads 0 until
    // the new stream seeks to the playhead).
    const sync = () => {
      const t = barTime(
        visible,
        v.readyState >= v.HAVE_CURRENT_DATA,
        v.currentTime,
      )
      if (t !== null) setTime(t)
    }
    const evs = ['pause', 'timeupdate', 'seeked', 'loadstart'] as const
    sync()
    evs.forEach((e) => v.addEventListener(e, sync))
    return () => evs.forEach((e) => v.removeEventListener(e, sync))
  }, [video, visible])
  return [time ?? (start && Math.floor(start)), setTime] as const
}

/** The <video>'s state for the bar, kept in sync by its events; restores
 *  the volume. `onPlay` restarts the hide countdown. */
function useMedia(
  video: RefObject<HTMLVideoElement | null>,
  onPlay: () => void,
) {
  const [paused, setPaused] = useState(true)
  const [muted, setMuted] = useState(false)
  const [volume, setVolume] = useState(0.5)
  const [full, setFull] = useState(false)
  useEffect(() => {
    const v = video.current
    if (!v) return
    const sync = () => {
      setPaused(v.paused)
      setMuted(v.muted)
      setVolume(v.volume)
    }
    const playing = () => {
      sync()
      onPlay()
    }
    const fs = () => setFull(!!document.fullscreenElement)
    // loadstart: a load drops a pending volumechange (handlers.ts, saveVol).
    const evs = ['pause', 'volumechange', 'loadstart'] as const
    loadVol(v)
    sync() // no volumechange when the stored level is the element's own (1)
    evs.forEach((e) => v.addEventListener(e, sync))
    v.addEventListener('play', playing)
    document.addEventListener('fullscreenchange', fs)
    return () => {
      evs.forEach((e) => v.removeEventListener(e, sync))
      v.removeEventListener('play', playing)
      document.removeEventListener('fullscreenchange', fs)
    }
  }, [video, onPlay])
  return { paused, muted, volume, full }
}

/** The seek bar and the clock. */
function Seek({
  time,
  duration,
  onSeek,
}: {
  /** Unset until known: the clock stays empty. */
  time?: number
  duration: number
  onSeek: (t: number) => void
}) {
  return (
    <div data-row className="row">
      <input
        type="range"
        data-seek="1"
        aria-label={t('player.seek')}
        min={0}
        max={duration || 0}
        step={1}
        value={Math.min(time ?? 0, duration || 0)}
        style={fill(duration && time ? time / duration : 0)}
        onChange={(e) => onSeek(Number(e.target.value))}
      />
      <span className="time">
        {time !== undefined && `${clock(time)} / ${clock(duration)}`}
      </span>
    </div>
  )
}

/** The popover's page and the setting whose page was open last. */
function usePopover() {
  const [page, setPage] = useState<Page>(null)
  const [from, setFrom] = useState(0)
  const open = (p: 'main' | number) => {
    if (p !== 'main') setFrom(p)
    setPage(p)
  }
  // The gear opens on the first row: never one ↓ above Report a problem,
  // which sends at once.
  const gear = () => {
    setFrom(0)
    setPage(page === null ? 'main' : null)
  }
  return { page, setPage, from, open, gear }
}

/** The popover: the main page (one row per setting) or one setting's options. */
function Menu({
  settings,
  page,
  from,
  menuRow,
  open,
  close,
}: {
  settings: Setting[]
  page: Page
  /** The setting whose page was open last: the main page focuses it. */
  from: number
  menuRow: RefObject<HTMLDivElement | null>
  open: (p: 'main' | number) => void
  close: () => void
}) {
  if (page === 'main')
    return (
      <div
        ref={menuRow}
        className="popover"
        data-page="main"
        role="menu"
        aria-label={t('player.settings')}
      >
        {settings.map((st, i) => (
          <button
            key={st.name}
            type="button"
            role="menuitem"
            data-focus={i === from}
            onClick={() => (st.act ? st.act() : open(i))}
          >
            {st.name}
            <small aria-live={st.act && 'polite'}>
              {st.act ? st.status : summary(st)}
            </small>
          </button>
        ))}
      </div>
    )
  const st = page === null ? undefined : settings[page]
  if (!st) return null
  return (
    <div ref={menuRow} className="popover" role="menu" aria-label={st.name}>
      <button
        type="button"
        role="menuitem"
        className="heading"
        onClick={() => open('main')}
      >
        ‹ {st.name}
      </button>
      {st.options.map((o) => {
        const on = o.value === st.value
        return (
          <button
            key={o.value}
            type="button"
            role="menuitemradio"
            aria-checked={on}
            data-focus={on}
            disabled={o.disabled}
            onClick={() => {
              close()
              if (!on) st.pick(o.value)
            }}
          >
            <span className="check">{on ? '✓' : ''}</span>
            {o.label}
            {o.hint && <small>{o.hint}</small>}
          </button>
        )
      })}
    </div>
  )
}

/** The button row: play, ±10 s, volume, Next episode, settings, fullscreen. */
function Buttons({
  media,
  ui,
  play,
  qBtn,
  menuOpen,
  onGear,
  onVolume,
  onNext,
}: {
  media: ReturnType<typeof useMedia>
  ui: Ui
  play: RefObject<HTMLButtonElement | null>
  qBtn: RefObject<HTMLButtonElement | null>
  menuOpen: boolean
  onGear: () => void
  onVolume: (x: number) => void
  onNext?: () => void
}) {
  const { paused, muted, volume, full } = media
  return (
    <div data-row className="row">
      <button
        ref={play}
        type="button"
        className="play"
        aria-label={t(paused ? 'player.play' : 'player.pause')}
        onClick={ui.toggle}
      >
        <Icon d={paused ? ICON.play : ICON.pause} />
      </button>
      <button
        type="button"
        className="skip"
        aria-label={t('player.rewind')}
        onClick={() => ui.seek(-SKIP)}
      >
        −10
      </button>
      <button
        type="button"
        className="skip"
        aria-label={t('player.forward')}
        onClick={() => ui.seek(SKIP)}
      >
        +10
      </button>
      <button
        type="button"
        aria-label={t(muted ? 'player.unmute' : 'player.mute')}
        onClick={ui.mute}
      >
        <Icon d={muted || volume === 0 ? ICON.muted : ICON.sound} />
      </button>
      <input
        type="range"
        data-volume="1"
        aria-label={t('player.volume')}
        className="volume"
        min={0}
        max={1}
        step={0.05}
        value={muted ? 0 : volume}
        style={fill(muted ? 0 : volume)}
        onChange={(e) => onVolume(Number(e.target.value))}
      />
      <span className="spacer" />
      {onNext && (
        <button
          type="button"
          className="next"
          aria-label={t('player.nextEpisode')}
          onClick={onNext}
        >
          <Icon d={ICON.next} />
          <span>{t('player.nextEpisode')}</span>
        </button>
      )}
      <button
        ref={qBtn}
        type="button"
        aria-label={t('player.options')}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={onGear}
      >
        <Icon d={ICON.gear} />
      </button>
      <button
        type="button"
        aria-label={t(full ? 'player.exitFullscreen' : 'player.fullscreen')}
        onClick={ui.fullscreen}
      >
        <Icon d={full ? ICON.unfull : ICON.full} />
      </button>
    </div>
  )
}

/** The top row: Back, then the title and the privacy badge. */
function Top({
  onBack,
  children,
}: {
  onBack?: () => void
  children: ReactNode
}) {
  return (
    <div data-row className="row top">
      {onBack && (
        <button type="button" aria-label={t('player.back')} onClick={onBack}>
          <Icon d={ICON.back} />
        </button>
      )}
      {children}
    </div>
  )
}

/** The row over the picture's middle, and the gap under it. */
const Notice = ({ children }: { children: ReactNode }) => (
  <>
    <div data-row className="over-picture">
      {children}
    </div>
    <span className="spacer" />
  </>
)

export function Controls({
  video,
  engine,
  duration,
  start,
  blocked,
  settings,
  onBack,
  onNext,
  meta,
  top,
  notice,
  inline,
  children,
}: {
  video: RefObject<HTMLVideoElement | null>
  /** Does the seeks: only it knows where a load starts. */
  engine: Refs['engine']
  duration: number
  /** Where playback starts, seconds; unset until known. */
  start?: number
  blocked: boolean
  settings: Setting[]
  onBack: () => void
  onNext?: () => void
  /** What the OS media controls show (lock screen, media keys). */
  meta?: Meta
  /** The overlay's top row after Back: title, privacy badge. */
  top?: ReactNode
  /** Shown over the picture, in the middle; keeps the bar up. */
  notice?: ReactNode
  inline?: boolean
  children: ReactNode
}) {
  const root = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const play = useRef<HTMLButtonElement>(null)
  const menuRow = useRef<HTMLDivElement>(null)
  const qBtn = useRef<HTMLButtonElement>(null)
  const timer = useRef(0)
  // Handlers live in refs (stable for the key listener); these keep them current.
  const back = useRef(onBack)
  const held = blocked || !!notice
  const isHeld = useRef(held)
  const pointer = useRef('') // last pointerType: clicks act only for a mouse
  useEffect(() => {
    back.current = onBack
    isHeld.current = held
  })
  const [shown, setShown] = useState(true)
  const { page, setPage, from, open, gear } = usePopover()
  const visible = useSharedBar(shown || held)
  const [time, setTime] = useTime(video, visible, start)
  const [r] = useState<Refs>(() => ({
    video,
    root,
    bar,
    play,
    menuRow,
    qBtn,
    timer,
    back,
    engine,
    held: isHeld,
  }))
  const [ui] = useState(() => makeUi(r, setShown, setPage, setTime))
  const media = useMedia(video, ui.poke)
  useMediaSession(video, ui, duration, meta, onNext)

  useEffect(() => {
    const v = video.current
    if (!v) return () => ui.stop()
    const key = (e: KeyboardEvent) => onKey(e, v, r, ui, setPage, !!inline)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('keydown', key)
      ui.stop()
    }
  }, [video, r, ui, inline, setPage])

  // Autoplay blocked: the bar stays up (paused) with Play focused, so one
  // Enter/tap starts playback.
  useEffect(() => {
    if (blocked) play.current?.focus({ preventScroll: true })
  }, [blocked])

  // Each page focuses its [data-focus] item (D-pad lands in it): on the main
  // page the setting just left, on an options page the current option.
  useEffect(() => {
    menuRow.current
      ?.querySelector<HTMLElement>('[data-focus="true"]')
      ?.focus({ preventScroll: true })
  }, [page])

  const onPicture = (e: { target: unknown }) =>
    !bar.current?.contains(e.target as Node)
  return (
    <div
      ref={root}
      className="player"
      data-idle={!visible}
      tabIndex={-1}
      onPointerMove={(e) => e.pointerType === 'mouse' && ui.poke()}
      onPointerDown={(e) => {
        pointer.current = e.pointerType
        const t = e.target as Element
        if (!menuRow.current?.contains(t) && !qBtn.current?.contains(t))
          setPage(null) // a click outside closes the popover
        ui[tap(e.pointerType === 'mouse', onPicture(e), visible)]()
      }}
      // A double click also toggles twice (net: unchanged), like most players.
      onClick={(e) =>
        pointer.current === 'mouse' && onPicture(e) && ui.toggle()
      }
      onDoubleClick={(e) => onPicture(e) && ui.fullscreen()}
    >
      {children}
      <div
        ref={bar}
        className="bar"
        data-shown={visible}
        // Clicks don't focus buttons, so ←/→ keep seeking after a click.
        onMouseDown={(e) =>
          (e.target as Element).closest('button') && e.preventDefault()
        }
      >
        {(!inline || top) && (
          <Top onBack={inline ? undefined : () => back.current()}>{top}</Top>
        )}
        <span className="spacer" />
        {notice && <Notice>{notice}</Notice>}
        <div className="bottom">
          <Seek time={time} duration={duration} onSeek={ui.seekTo} />
          <Menu
            settings={settings}
            page={page}
            from={from}
            menuRow={menuRow}
            open={open}
            close={ui.close}
          />
          <Buttons
            media={media}
            ui={ui}
            play={play}
            qBtn={qBtn}
            menuOpen={page !== null}
            onGear={gear}
            onVolume={(x) => video.current && setVol(video.current, x)}
            onNext={nextButton(time ?? 0, duration) ? onNext : undefined}
          />
        </div>
      </div>
    </div>
  )
}
