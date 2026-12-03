import { useState } from 'react'
import { arrowFocus } from '../../shared/focus'
import { setTv, tvOn } from '../../shared/settings'
import { t } from '../../shared/i18n'

/** The TV-mode checkbox, on the sign-in page and in Settings: both read the
 * stored value on mount, so a change in one shows in the other. */
export function TvToggle() {
  const [on, setOn] = useState(tvOn)
  return (
    <label className="setting">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => {
          setTv(e.target.checked)
          setOn(e.target.checked)
        }}
      />{' '}
      {t('tv.mode')}
    </label>
  )
}

/** First visit on a maybe-TV (settings.ts askTv): one question before
 * anything else; both answers are stored, so it never comes back. */
export function TvAsk({ done }: { done: () => void }) {
  const answer = (on: boolean) => {
    setTv(on)
    done()
  }
  return (
    <main className="signin" onKeyDown={arrowFocus}>
      <h1>{t('tv.askTitle')}</h1>
      <p className="muted">{t('tv.askText')}</p>
      <button
        type="button"
        className="primary wide"
        autoFocus
        onClick={() => answer(true)}
      >
        {t('tv.yes')}
      </button>
      <button type="button" className="wide" onClick={() => answer(false)}>
        {t('tv.no')}
      </button>
    </main>
  )
}
