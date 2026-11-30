// The countdown at an episode's end (next.ts): its clock lives here, not in
// the card, so a screen can report it to the phone (Player.tsx).
import { useEffect, useRef, useState } from 'react'
import { autoplayOn } from '../../shared/settings'
import { NextCard } from './NextCard'
import { secondsLeft } from './next'

/** The card for one item's end: `ended` starts the countdown (Autoplay on
 * and a next episode to play) or ends as before (`onEnded`); `hide` drops
 * it, `cancel` drops it and ends. `left`: its seconds left while it shows.
 * At 0 it plays the next one. */
export function useNextCard(
  itemId: string,
  name: string | undefined,
  playNext: (() => void) | undefined,
  onEnded: (() => void) | undefined,
) {
  const [end, setEnd] = useState<{ id: string; from: number }>()
  const [now, setNow] = useState(0)
  const on = !!(name && playNext && end?.id === itemId)
  const left = on && end ? secondsLeft(end.from, now) : undefined
  const play = useRef(playNext)
  useEffect(() => {
    play.current = playNext
  })
  useEffect(() => {
    if (!on) return
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [on])
  useEffect(() => {
    if (left === 0) play.current?.()
  }, [left])

  const hide = () => setEnd(undefined)
  const cancel = () => {
    hide()
    onEnded?.()
  }
  const ended = () => {
    if (!playNext || !autoplayOn()) return onEnded?.()
    const t = Date.now()
    setNow(t)
    setEnd({ id: itemId, from: t })
  }
  const card = name && playNext && left !== undefined && (
    <NextCard name={name} left={left} onPlay={playNext} onCancel={cancel} />
  )
  return { ended, hide, cancel, left, card }
}
