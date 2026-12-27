// The player (its page, or inline on the detail page): the video, its
// controls and settings menus, the next episode button and countdown card
// (NextCard.tsx). Playback itself (loads, fallbacks, resume, screen mode) is
// the Engine's (engine.ts); `remote` feeds it a phone's commands and
// `onState` gets the playback state about once a second and on every change
// (what of it is posted: screen/statePoster.ts).
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ErrorView } from '../../shared/ErrorView'
import { debugOn } from '../../shared/diag'
import type { AppError } from '../../shared/errors'
import { t } from '../../shared/i18n'
import {
  compatibleOn,
  quality,
  rawOn,
  setQuality,
  tvOn,
} from '../../shared/settings'
import type { Speed } from '../../shared/speed'
import type { ScreenCommand, ScreenState } from '../gateways/api'
import { primary, useArt, useTunnel } from '../library/art'
import { Controls, Icon, type Setting } from './Controls'
import { ICON } from './icons'
import { PAUSE_EVENTS, pauseSign, still } from './pauseSign'
import { useNextCard } from './useNextCard'
import { Privacy } from './Privacy'
import { useNext } from '../library/queries'
import { Engine, START_VIEW, type View } from './engine'
import { qualityOptions } from './quality'
import type { Quality } from './profile'
import { episodeLine, TICKS_PER_SECOND, type Item } from '../library/items'
import { STALL_EVENTS, stalls } from './stall'
import { useReport } from './useReport'
import { metaOf } from './mediaSession'

// oxlint-disable-next-line complexity -- render branching
export function Player({
  pc,
  speed,
  itemId,
  startTicks,
  remote,
  onState,
  onExit,
  onNext,
  onEnded,
  inline,
}: {
  pc: RTCPeerConnection
  speed?: Speed
  itemId: string
  startTicks?: number // unset: Jellyfin's saved position
  /** Subscribes to commands; returns the unsubscribe. Must be stable. */
  remote?: (apply: (c: ScreenCommand) => void) => () => void
  /** Playback state for the screen. Read through a ref. */
  onState?: (s: ScreenState) => void
  onExit: (item: Item | null) => void
  /** Plays another item; unset = no "Next episode" nor countdown. */
  onNext?: (item: Item) => void
  onEnded?: () => void
  /** On the detail page, under its title row and the shell's badge: no Back
   * button; outside fullscreen the title and badge are hidden (Player.css). */
  inline?: boolean
}) {
  const { gatewayId } = useTunnel()
  const video = useRef<HTMLVideoElement>(null)
  const stalled = useStall(video)
  const [view, setView] = useState<View>(START_VIEW)
  const patch = (p: Partial<View>) => setView((v) => ({ ...v, ...p }))
  const { item, file, link, tracks, subs } = view
  const [q, setQ] = useState(quality)
  const [compat] = useState(compatibleOn) // as the engine reads it: once
  const [debug] = useState(debugOn)
  const filled = useFilled(!inline)
  const engine = useRef<Engine>(null)
  const series = onNext && item?.Type === 'Episode' ? item.SeriesId : undefined
  const next = useNext(itemId, series)
  const playNext = next && onNext && (() => onNext(next))
  const end = useNextCard(itemId, next && episodeLine(next), playNext, onEnded)
  const report = useReport(pc)
  const meta = useMeta(item)
  const stateRef = useScreenNext(onState, remote, next?.Id, end)

  // A new pc (the tunnel was replaced) keeps the engine: it reloads.
  const tunnel = useRef({ pc, speed })
  useEffect(() => {
    if (tunnel.current.pc === pc) return
    tunnel.current = { pc, speed }
    engine.current?.reconnect()
  }, [pc, speed])

  useEffect(() => {
    const v = video.current
    if (!v) return
    const e = new Engine({
      pc: () => tunnel.current.pc,
      v,
      itemId,
      speed: () => tunnel.current.speed,
      set: patch,
      onState: () => stateRef.current,
    })
    engine.current = e
    return e.open(gatewayId, startTicks, remote)
  }, [itemId, startTicks, remote, gatewayId, stateRef]) // stateRef: a ref, stable

  const notice = noticeOf(view, report)

  return (
    <div className={filled ? 'player-filled' : undefined}>
      <Controls
        video={video}
        engine={engine}
        duration={(item?.RunTimeTicks ?? 0) / TICKS_PER_SECOND}
        start={view.start}
        blocked={view.blocked}
        settings={[
          {
            name: t('player.quality'),
            value: q,
            status: view.now,
            options: qualityOptions(file, q, link, rawOn(), compat, debug),
            pick: (v) => {
              const next = v as Quality
              setQ(next)
              patch({ now: undefined }) // until the reload's decision
              setQuality(next)
              engine.current?.pickQuality(next)
            },
          },
          // Only with a choice to make: one track = no entry.
          ...(tracks.length > 1
            ? [
                {
                  name: t('player.audio'),
                  value: view.audio,
                  options: tracks,
                  pick: (v: string) => {
                    patch({ audio: v })
                    engine.current?.pickAudio(Number(v))
                  },
                },
              ]
            : []),
          // Only with a text subtitle: Off alone = no entry.
          ...(subs.length > 1
            ? [
                {
                  name: t('player.subtitles'),
                  value: view.subtitle,
                  options: subs,
                  pick: (v: string) => {
                    patch({ subtitle: v })
                    engine.current?.pickSub(Number(v))
                  },
                },
              ]
            : []),
          report,
        ]}
        onBack={() => onExit(item)}
        inline={inline}
        notice={filled && notice}
        onNext={playNext}
        meta={meta}
        top={
          <>
            <hgroup className="now">
              <h2>{item?.SeriesName ?? item?.Name}</h2>
              {item?.SeriesName && <p>{episodeLine(item)}</p>}
            </hgroup>
            <Privacy gatewayId={gatewayId} pc={pc} />
          </>
        }
      >
        {/* A task later: onEnded may unmount the player at once, and the
            engine's own `ended` listener (the Played save) must run first. */}
        <video
          ref={video}
          onEnded={() => setTimeout(end.ended)}
          onPlay={end.hide}
          onSeeking={end.hide}
        />
        {end.card}
        {stalled && !view.err && (
          <span
            className="stall"
            role="status"
            aria-label={t('player.loading')}
          />
        )}
        <PauseSign video={video} screen={!!onState} view={view} />
      </Controls>
      {!filled && notice}
    </div>
  )
}

/** TV mode: while it plays, the player has the whole page (Player.css). */
function useFilled(ownPage: boolean) {
  const [tv] = useState(tvOn)
  const on = tv && ownPage
  useLayoutEffect(() => {
    if (!on) return
    const { classList } = document.documentElement
    classList.add('filled')
    return () => classList.remove('filled')
  }, [on])
  return on
}

/** What the viewer must read before anything plays on; nothing: false. */
const noticeOf = ({ blocked, err }: View, report: Setting) =>
  (blocked || !!err) && (
    <>
      {blocked && <p>{t('player.pressPlay')}</p>}
      {err && <PlaybackError err={err} report={report} />}
    </>
  )

/** The playback error, with a button that sends the problem report. */
function PlaybackError({ err, report }: { err: AppError; report: Setting }) {
  return (
    <ErrorView error={err}>
      <p className="state-actions">
        <button type="button" onClick={report.act}>
          {t('player.sendReport')}
        </button>
      </p>
      {report.status && <p role="status">{report.status}</p>}
    </ErrorView>
  )
}

const ART_WIDTH = 512

/** What the OS media controls show: title + artwork (fetched only for them). */
function useMeta(item: Item | null) {
  const art = useArt(
    item && primary(item),
    ART_WIDTH,
    !!item && 'mediaSession' in navigator,
  )
  return item ? metaOf(item, art.data) : undefined
}

/** Whether the picture is waiting for data (stall.ts). */
function useStall(video: React.RefObject<HTMLVideoElement | null>) {
  const [on, setOn] = useState(false)
  useEffect(() => {
    const v = video.current
    if (!v) return
    const f = (e: Event) => setOn(stalls(e.type))
    STALL_EVENTS.forEach((n) => v.addEventListener(n, f))
    return () => STALL_EVENTS.forEach((n) => v.removeEventListener(n, f))
  }, [video])
  return on
}

/** Screen mode's pause icon (pauseSign.ts). */
function PauseSign({
  video,
  screen,
  view,
}: {
  video: React.RefObject<HTMLVideoElement | null>
  screen: boolean
  view: View
}) {
  const [on, setOn] = useState(false)
  useEffect(() => {
    const v = video.current
    if (!v) return
    const f = () => setOn(still(v))
    PAUSE_EVENTS.forEach((n) => v.addEventListener(n, f))
    return () => PAUSE_EVENTS.forEach((n) => v.removeEventListener(n, f))
  }, [video])
  if (view.err || !pauseSign(screen, on, view.blocked)) return null
  return (
    <span className="paused" role="status" aria-label={t('player.paused')}>
      <Icon d={ICON.pause} />
    </span>
  )
}

/** Screen mode: the state for the phone carries the countdown (`next`), and
 * the phone's cancelNext cancels it. Returns onState, as a ref. */
function useScreenNext(
  onState: ((s: ScreenState) => void) | undefined,
  remote: ((apply: (c: ScreenCommand) => void) => () => void) | undefined,
  nextId: string | undefined,
  end: { left?: number; cancel: () => void },
) {
  const next =
    nextId && end.left !== undefined
      ? { itemId: nextId, secondsLeft: end.left }
      : undefined
  const stateRef = useRef(onState)
  const cancel = useRef(end.cancel)
  useEffect(() => {
    stateRef.current = onState && ((s) => onState({ ...s, next }))
    cancel.current = end.cancel
  })
  useEffect(
    () =>
      remote?.((c) => {
        if (c.type === 'cancelNext') cancel.current()
      }),
    [remote],
  )
  return stateRef
}
