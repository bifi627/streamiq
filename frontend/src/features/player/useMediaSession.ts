// Wires mediaSession.ts to the player: title + artwork, the OS buttons onto
// the control bar's handlers, and the play state + position from the video.
import { useEffect, useRef, type RefObject } from 'react'
import {
  bindActions,
  bindMeta,
  handlersOf,
  positionOf,
  type Meta,
} from './mediaSession'
import type { Ui } from './handlers'

const ms = () =>
  typeof navigator !== 'undefined' ? navigator.mediaSession : undefined

// `playing`/`waiting`: a stall mid-play would leave the OS clock running ahead.
const POSITION_EVENTS = [
  'play',
  'playing',
  'waiting',
  'pause',
  'seeked',
  'ratechange',
  'durationchange',
  'loadedmetadata',
]

export function useMediaSession(
  video: RefObject<HTMLVideoElement | null>,
  ui: Ui,
  duration: number,
  meta: Meta | undefined,
  next: (() => void) | undefined,
) {
  const { title, artist, artwork } = meta ?? {}
  useEffect(
    () =>
      bindMeta(ms(), title === undefined ? null : { title, artist, artwork }),
    [title, artist, artwork],
  )

  const nextRef = useRef(next)
  useEffect(() => {
    nextRef.current = next
  })
  const hasNext = !!next
  useEffect(
    () =>
      bindActions(
        ms(),
        handlersOf({
          paused: () => video.current?.paused ?? true,
          toggle: () => void ui.toggle(),
          seek: (by) => void ui.seek(by),
          seekTo: (t) => void ui.seekTo(t),
          next: hasNext ? () => nextRef.current?.() : undefined,
        }),
      ),
    [video, ui, hasNext],
  )

  const dur = useRef(duration)
  useEffect(() => {
    dur.current = duration
  })
  useEffect(() => {
    const v = video.current
    const s = ms()
    if (!v || !s) return
    const sync = () => {
      s.playbackState = v.paused ? 'paused' : 'playing'
      const p = positionOf(
        dur.current || v.duration,
        v.currentTime,
        v.playbackRate,
      )
      try {
        if (p) s.setPositionState?.(p)
      } catch {
        // a position past a duration the OS saw shrink: next event fixes it
      }
    }
    POSITION_EVENTS.forEach((n) => v.addEventListener(n, sync))
    return () => {
      POSITION_EVENTS.forEach((n) => v.removeEventListener(n, sync))
      s.playbackState = 'none'
      s.setPositionState?.()
    }
  }, [video])
}
