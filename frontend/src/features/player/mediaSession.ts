// The OS media controls (lock screen, media keys, headphones, the Windows
// overlay) through the Media Session API: what we tell it and which of its
// buttons we take. Where it is missing (webOS) every call here is a no-op.
import type { Item } from '../library/items'
import { SKIP } from './keys.ts'
import { noop } from '../../shared/noop.ts'

export type Meta = { title: string; artist?: string; artwork?: string }

/** An episode is its name by its series; artwork: a blob: URL, since the OS
 * can't fetch over the tunnel. */
export const metaOf = (i: Item, artwork?: string | null): Meta => ({
  title: i.Name,
  ...(i.Type === 'Episode' && i.SeriesName ? { artist: i.SeriesName } : {}),
  ...(artwork ? { artwork } : {}),
})

/** The control bar's own handlers (handlers.ts makeUi) the OS buttons call. */
export type Acts = {
  paused: () => boolean
  toggle: () => void
  seek: (by: number) => void
  seekTo: (t: number) => void
  next?: () => void // unset: no next episode, no nexttrack
}

const ACTIONS: MediaSessionAction[] = [
  'play',
  'pause',
  'seekbackward',
  'seekforward',
  'seekto',
  'nexttrack',
]

/** Which OS buttons do what; an action left out gets no handler. */
export function handlersOf(a: Acts) {
  const h: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {
    play: () => a.paused() && a.toggle(),
    pause: () => !a.paused() && a.toggle(),
    seekbackward: () => a.seek(-SKIP),
    seekforward: () => a.seek(SKIP),
    seekto: (d) => d.seekTime !== undefined && a.seekTo(d.seekTime),
  }
  if (a.next) h.nexttrack = a.next
  return h
}

/** Sets every action's handler (null: none); returns what clears them all. */
export function bindActions(
  ms: MediaSession | undefined,
  h: ReturnType<typeof handlersOf>,
) {
  const set = (k: MediaSessionAction, f: MediaSessionActionHandler | null) => {
    try {
      ms?.setActionHandler(k, f)
    } catch {
      /* an action this browser doesn't know: that OS button stays unused */
    }
  }
  ACTIONS.forEach((k) => set(k, h[k] ?? null))
  return () => ACTIONS.forEach((k) => set(k, null))
}

/** Shows the title and artwork; returns what clears them. */
export function bindMeta(ms: MediaSession | undefined, m: Meta | null) {
  if (!ms || typeof MediaMetadata === 'undefined') return noop
  ms.metadata =
    m &&
    new MediaMetadata({
      title: m.title,
      artist: m.artist ?? '',
      artwork: m.artwork ? [{ src: m.artwork }] : [],
    })
  return () => {
    ms.metadata = null
    ms.playbackState = 'none'
  }
}

/** The OS progress bar's state; null while the duration is unknown. */
export function positionOf(
  duration: number,
  time: number,
  rate: number,
): MediaPositionState | null {
  if (!(duration > 0 && Number.isFinite(duration))) return null
  return {
    duration,
    position: Math.max(0, Math.min(time, duration)),
    playbackRate: rate > 0 ? rate : 1,
  }
}
