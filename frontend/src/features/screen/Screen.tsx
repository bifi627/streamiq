// The screen feature: a TV in screen mode, the phone's "Play on…"
// and its remote. Routes in App.tsx; the remote's decisions live in remote.ts.
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { PageBar } from '../../shared/PageBar'
import { useBack } from '../../shared/slots'
import {
  Link,
  useCanGoBack,
  useNavigate,
  useRouter,
} from '@tanstack/react-router'
import { browserName } from '../pairing/connect'
import { toAppError } from '../../shared/errors'
import * as jf from '../library/jellyfin'
import { event } from '../../shared/diag'
import {
  clientsOn,
  commandScreen,
  postScreenState,
  screenFeed,
  type Screen,
  type ScreenCommand,
  type ScreenState,
} from '../gateways/api'
import { clampSeek, playOnOptions, polled } from './remote'
import { serial } from './serial'
import { picked, reported, startingMs } from './starting'
import { statePoster } from './statePoster'
import { JumpScareMarks, JumpScares } from './JumpScareControls'
import { UpNext } from './UpNext'
import { loadJumpScares } from './jumpscares'
import { Player } from '../player/Player'
import {
  audioTracks,
  clock,
  isBack,
  subtitleTracks,
  TICKS_PER_SECOND,
  type Item,
} from '../library/items'
import { Icon } from '../player/Controls'
import { ICON } from '../player/icons'
import { backdrop, primary, useTunnel, useTunnelQuery } from '../library/art'
import { useOpenScreens, useScreens } from '../library/queries'
import { tvOn } from '../../shared/settings'
import { Artwork } from '../library/Home'
import { t } from '../../shared/i18n'

type Play = { itemId: string; startTicks?: number; n: number }
/** The next play: n is its Player's key, so even the same item gets a new one. */
const playing = (itemId: string, startTicks?: number) => (p: Play | null) => ({
  itemId,
  startTicks,
  n: (p?.n ?? 0) + 1,
})

// Screen mode (docs/protocol.md "Screens"): this device holds GET
// /streamiq/screen and plays what a phone on the same gateway sends. The screen
// lives as long as this view: leaving it (Back, tab closed) closes the channel,
// which removes the screen on the gateway; leaving the gateway frees the
// shared session. No devtools on a TV: everything goes to the diagnostics log.
export function ScreenPage() {
  const { gatewayId, pc, speed } = useTunnel()
  const navigate = useNavigate()
  const [play, setPlay] = useState<Play | null>(null)
  // Why this pc's screen ended: a new pc (a dropped tunnel's replacement)
  // registers a new screen, so an old pc's end no longer shows.
  const [end, setEnd] = useState<{ pc: RTCPeerConnection; why: string } | null>(
    null,
  )
  const ended = end?.pc === pc ? end.why : null
  const players = useRef(new Set<(c: ScreenCommand) => void>())
  // Commands between a play and its Player's subscribe, replayed to it
  // (StrictMode subscribes twice in one commit); then null: live only.
  const since = useRef<ScreenCommand[] | null>(null)
  const remote = useCallback((apply: (c: ScreenCommand) => void) => {
    players.current.add(apply)
    const early = since.current
    early?.forEach(apply)
    setTimeout(() => {
      if (since.current === early) since.current = null
    })
    return () => void players.current.delete(apply)
  }, [])
  const post = useMemo(() => statePoster((s) => postScreenState(pc, s)), [pc])
  const router = useRouter()
  const canGoBack = useCanGoBack()
  // Pops the screen off history (or replaces it), so a later Back never
  // lands on it and reopens a screen the user didn't choose.
  const leave = useCallback(
    () =>
      canGoBack
        ? router.history.back()
        : navigate({
            to: '/g/$gatewayId',
            params: { gatewayId },
            replace: true,
          }),
    [router, canGoBack, navigate, gatewayId],
  )
  useEffect(() => {
    const active = () =>
      (navigator as { userActivation?: { hasBeenActive: boolean } })
        .userActivation?.hasBeenActive ?? '?'
    event(
      `screen: open · ${navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0] ?? navigator.userAgent} · user activation ${active()}`,
    )
    // Screen saver / power saving may freeze the page: log for how long.
    let last = Date.now()
    const watchdog = setInterval(() => {
      const gap = Date.now() - last
      if (gap > 30_000)
        event(`screen: page frozen ~${Math.round(gap / 1000)} s`)
      last = Date.now()
    }, 5_000)
    const close = screenFeed(
      pc,
      (c) => {
        event(`screen: ${c.type} · user activation ${active()}`)
        if (c.type === 'play') {
          players.current.clear() // the old Player is on its way out
          since.current = []
          setPlay(playing(c.itemId, c.startTicks))
        } else if (c.type === 'stop') setPlay(null)
        else {
          since.current?.push(c)
          players.current.forEach((apply) => apply(c))
        }
      },
      (why) => {
        event(`screen: ended (${why})`)
        setEnd({ pc, why })
      },
    )
    return () => {
      clearInterval(watchdog)
      close()
    }
  }, [pc])
  useEffect(() => {
    if (!play) post(IDLE)
  }, [play, post])
  // The remote's Back on the waiting view; the player handles its own.
  useEffect(() => {
    if (play) return
    const key = (e: KeyboardEvent) => {
      if (!isBack(e)) return
      e.preventDefault() // else the browser's own Back runs too
      leave()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [play, leave])

  // The name the gateway stores, so a rename shows here too: it's what
  // the phone's Play on list offers. The auto name until it answers (older gateway).
  const [name, setName] = useState(browserName)
  useEffect(() => {
    clientsOn(pc).then(
      (l) => {
        const me = l.find((c) => c.self)
        if (me) setName(me.name)
      },
      (e) => event(`screen: own client name failed: ${e}`),
    )
  }, [pc])
  return (
    <>
      <PageBar title={t('screen.title')} onBack={leave} />
      {ended && (
        <p role="alert" className="screen-ended">
          {t('screen.ended', { why: ended })}{' '}
          <Link to="/gateways">{t('screen.backToGateways')}</Link>{' '}
          {t('screen.openAgain')}
        </p>
      )}
      {play ? (
        <>
          <p className="muted no-tv">
            <small>📱 {t('screen.controlled')}</small>
          </p>
          <Player
            key={play.n}
            pc={pc}
            speed={speed}
            itemId={play.itemId}
            startTicks={play.startTicks}
            remote={remote}
            onState={post}
            onExit={() => setPlay(null)}
            onNext={(i) => setPlay(playing(i.Id))}
          />
        </>
      ) : (
        !ended && (
          // Read from the couch: big, centered, one action.
          <div className="screen-wait">
            <Icon d={ICON.tv} />
            <h2>{t('screen.named', { name })}</h2>
            <ol>
              <li>{t('screen.step1')}</li>
              <li>{t('screen.step2')}</li>
              <li>
                {t('screen.step3')} <b>{name}</b>
              </li>
            </ol>
            {/* No autoFocus: one stray OK would end screen mode. */}
            <button type="button" onClick={leave}>
              {t('screen.leave')}
            </button>
          </div>
        )
      )}
    </>
  )
}

// "Play on…": a native picker of the gateway's open screens (only a device in
// screen mode is one); none open, or this is a TV: nothing.
export function PlayOn({ pc, item }: { pc: RTCPeerConnection; item: Item }) {
  const { gatewayId } = useTunnel()
  const navigate = useNavigate()
  const tv = tvOn()
  const screens = useOpenScreens(gatewayId, pc, !tv)
  const [msg, setMsg] = useState('')
  if (tv || !screens?.length) return null
  const options = playOnOptions(screens)
  const remote = (screenId: string) =>
    navigate({
      to: '/g/$gatewayId/remote/$screenId',
      params: { gatewayId, screenId },
    })
  const pick = (value: string) => {
    const o = options.find((x) => x.value === value)
    if (!o) return
    setMsg('')
    if (o.remote) return remote(o.screenId)
    // No startTicks: the TV resumes from fresh UserData (this listing may be stale).
    const play: ScreenCommand = { type: 'play', itemId: item.Id }
    commandScreen(pc, o.screenId, play).then(
      () => {
        picked(o.screenId)
        remote(o.screenId)
      },
      (e) => setMsg(toAppError(e).message),
    )
  }
  return (
    <div className="play-on">
      <select
        aria-label={t('screen.playOn')}
        value=""
        onChange={(e) => pick(e.target.value)}
      >
        <option value="" disabled>
          {t('screen.playOn')}
        </option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {msg && (
        <p>
          <small>{msg}</small>
        </p>
      )}
    </div>
  )
}

const IDLE: ScreenState = {
  itemId: '',
  positionTicks: 0,
  durationTicks: 0,
  paused: true,
  audio: null,
  subtitle: null,
}

// Phone remote view: follows the screen's state (GET /streamiq/screens
// every second) and sends commands one at a time, in order (each POST is its
// own channel). Two phones see the same state; the last command wins.
export function RemotePage({ screenId }: { screenId: string }) {
  const { gatewayId } = useTunnel()
  const navigate = useNavigate()
  const back = useBack(() =>
    navigate({ to: '/g/$gatewayId', params: { gatewayId } }),
  )
  return (
    <>
      <PageBar title={t('screen.remote')} onBack={back} />
      <Remote screenId={screenId} />
    </>
  )
}

/** The TV is loading what this phone just picked: no title from it yet. */
function useStarting(screenId: string, screen?: Screen | null) {
  const playing = !!screen?.state?.itemId
  const [left, setLeft] = useState(() => startingMs(screenId))
  if (playing && left) setLeft(0)
  useEffect(() => {
    if (playing) reported(screenId)
  }, [screenId, playing])
  useEffect(() => {
    if (!left) return
    const timer = setTimeout(() => setLeft(0), left)
    return () => clearTimeout(timer)
  }, [left])
  return left > 0
}

function Remote({ screenId }: { screenId: string }) {
  const { gatewayId, pc } = useTunnel()
  const [msg, setMsg] = useState('') // the last command's error
  const q = useScreens(gatewayId, pc, screenId)
  const down = q.error ? toAppError(q.error).message : '' // the last poll's
  const [wasDown, setWasDown] = useState('')
  const { screen, recovered } = polled(screenId, q.data, down, wasDown)
  if (down !== wasDown) {
    setWasDown(down)
    if (recovered) setMsg('') // a command error from the outage is stale
  }
  const starting = useStarting(screenId, screen)
  // A drag sends many seeks: a queued seek is replaced by the newer one.
  const send = useMemo(
    () =>
      serial(
        (c: ScreenCommand) =>
          commandScreen(pc, screenId, c).then(
            () => setMsg(''), // a command that works clears the last one's error
            (e) => setMsg(toAppError(e).message),
          ),
        (queued, c) => queued.type === 'seek' && c.type === 'seek',
      ),
    [pc, screenId],
  )

  if (screen === undefined)
    return <p className="remote">{down || t('screen.connecting')}</p>
  const library = (
    <Link to="/g/$gatewayId" params={{ gatewayId }}>
      {t('nav.library')}
    </Link>
  )
  if (!screen)
    return (
      <div className="remote">
        <p role="alert">
          {t('screen.closed')} {library}
        </p>
      </div>
    )
  const st = screen.state
  // Phone first: one column, the keys low enough for a thumb.
  return (
    <div className="remote">
      <h2>
        <Icon d={ICON.tv} />
        {t('screen.remoteOf', { name: screen.name })}
      </h2>
      {st?.itemId ? (
        <Playing key={st.itemId} st={st} send={send} />
      ) : (
        <Idle starting={starting} name={screen.name} library={library} />
      )}
      {(down || msg) && (
        <p>
          <small>{down || msg}</small>
        </p>
      )}
    </div>
  )
}

/** The remote while the screen reports no title. */
function Idle({
  starting,
  name,
  library,
}: {
  starting: boolean
  name: string
  library: ReactNode
}) {
  if (starting) return <p role="status">{t('screen.starting', { name })}</p>
  return (
    <p>
      {t('screen.nothingPlaying')} {library}
    </p>
  )
}

// The remote while the screen plays st.itemId: art, seek bar, keys, tracks.
function Playing({
  st,
  send,
}: {
  st: ScreenState
  send: (c: ScreenCommand) => void
}) {
  const [drag, setDrag] = useState<number | null>(null) // seek bar, seconds
  const dragging = useRef(0)
  useEffect(() => () => clearTimeout(dragging.current), [])
  const item = useTunnelQuery<Item>(jf.item(st.itemId)).data ?? null
  const [scares, setScares] = useState(() => loadJumpScares(st.itemId)) // keyed by item
  const pos = st.positionTicks / TICKS_PER_SECOND
  const dur = st.durationTicks / TICKS_PER_SECOND
  const shown = drag ?? pos
  const seek = (t: number) => {
    t = clampSeek(t, dur)
    setDrag(t) // until the TV's state catches up
    clearTimeout(dragging.current)
    dragging.current = window.setTimeout(() => setDrag(null), 2000)
    send({ type: 'seek', ticks: Math.floor(t * TICKS_PER_SECOND) })
  }
  const art = item && (backdrop(item) ?? primary(item))
  return (
    <>
      {/* always the box, empty until the art is known: the keys never jump */}
      <Artwork
        art={art}
        width={780}
        // no backdrop: the poster whole, not a band of it
        className={`art remote-art${item && !backdrop(item) ? ' whole' : ''}`}
      />
      <h3>{item?.Name}</h3>
      {st.next && <UpNext next={st.next} send={send} />}
      <div className="seek-wrap">
        <input
          type="range"
          aria-label={t('screen.position')}
          min={0}
          max={Math.max(dur, 1)}
          step={1}
          value={shown}
          onChange={(e) => seek(Number(e.target.value))}
          className="seek"
        />
        <JumpScareMarks list={scares} dur={dur} />
      </div>
      <small className="remote-time">
        {clock(shown)} / {clock(dur)}
      </small>
      <div className="remote-keys">
        <button type="button" onClick={() => seek(shown - 10)}>
          {t('screen.back10')}
        </button>
        <button
          type="button"
          className="primary"
          aria-label={t(st.paused ? 'player.play' : 'player.pause')}
          onClick={() => send({ type: st.paused ? 'resume' : 'pause' })}
        >
          <Icon d={st.paused ? ICON.play : ICON.pause} />
        </button>
        <button type="button" onClick={() => seek(shown + 10)}>
          {t('screen.forward10')}
        </button>
      </div>
      <button
        type="button"
        className="secondary"
        onClick={() => send({ type: 'stop' })}
      >
        <Icon d={ICON.stop} />
        {t('screen.stop')}
      </button>
      <Tracks streams={item?.MediaStreams} st={st} send={send} />
      <JumpScares
        itemId={st.itemId}
        list={scares}
        setList={setScares}
        pos={shown}
      />
    </>
  )
}

// The remote's audio and subtitle pickers, each only when there is a choice.
function Tracks({
  streams,
  st,
  send,
}: {
  streams: Item['MediaStreams']
  st: ScreenState
  send: (c: ScreenCommand) => void
}) {
  const audio = audioTracks(streams)
  const subs = subtitleTracks(streams)
  return (
    <>
      {audio.length > 1 && (
        <label>
          {t('player.audio')}
          <select
            value={String(st.audio ?? '')}
            onChange={(e) =>
              send({ type: 'tracks', audio: Number(e.target.value) })
            }
          >
            {st.audio == null && (
              <option value="">{t('screen.default')}</option>
            )}
            {audio.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {subs.length > 1 && (
        <label>
          {t('player.subtitles')}
          <select
            value={String(st.subtitle ?? -1)}
            onChange={(e) =>
              send({ type: 'tracks', subtitle: Number(e.target.value) })
            }
          >
            {subs.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  )
}
