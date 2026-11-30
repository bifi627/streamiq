// The card at an episode's end: the next one plays after a countdown unless
// cancelled (useNextCard.tsx counts). Its keys come before the bar's (a capture listener):
// OK presses the focused button, Back cancels, an arrow switches buttons.
import { useEffect, useRef } from 'react'
import { isBack } from '../library/items'
import { cardKey } from './next'

export function NextCard({
  name,
  left,
  onPlay,
  onCancel,
}: {
  name: string
  left: number
  onPlay: () => void
  onCancel: () => void
}) {
  const play = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const acts = useRef({ onCancel })
  useEffect(() => {
    acts.current = { onCancel }
  })

  useEffect(() => {
    play.current?.focus({ preventScroll: true })
    const key = (e: KeyboardEvent) => {
      const k = cardKey(isBack(e), e.key)
      if (!k) return
      e.stopPropagation() // not the bar's, nor the page's
      if (k === 'activate') return // the focused button's own click
      e.preventDefault()
      if (k === 'cancel') acts.current.onCancel()
      else
        (document.activeElement === play.current
          ? cancel
          : play
        ).current?.focus()
    }
    addEventListener('keydown', key, true)
    return () => removeEventListener('keydown', key, true)
  }, [])

  // Clicks stay here: on the picture they would play-pause the video.
  const stop = (e: React.SyntheticEvent) => e.stopPropagation()
  return (
    <div
      className="next-card"
      role="dialog"
      aria-label="Up next"
      onPointerDown={stop}
      onClick={stop}
      onDoubleClick={stop}
    >
      <p className="next-name">{name}</p>
      <p role="status">Next episode in {left} s</p>
      <div className="next-actions">
        <button ref={play} type="button" className="primary" onClick={onPlay}>
          Play now
        </button>
        <button ref={cancel} type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}
