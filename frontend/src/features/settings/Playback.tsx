import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { PageBar } from '../../shared/PageBar'
import { useBack } from '../../shared/slots'
import { arrowFocus } from '../../shared/focus'
import {
  autoplayOn,
  compatibleOn,
  dataSaver,
  dataSaverOn,
  netInfo,
  rawOn,
  setAutoplay,
  setCompatible,
  setDataSaver,
  setRaw,
  setSpeedEvery,
  speedEvery,
} from '../../shared/settings'
import { netReport } from './network'
import { COUNTDOWN } from '../player/next'
import { t } from '../../shared/i18n'

// /settings/playback: autoplay, compatible mode, data saver, measuring, Raw.
export function Playback() {
  const navigate = useNavigate()
  const back = useBack(() => navigate({ to: '/settings', replace: true }))
  const [autoplay, setAutoplayOn] = useState(autoplayOn)
  const [compatible, setOn] = useState(compatibleOn)
  const [raw, setRawOn] = useState(rawOn)
  const [saver, setSaver] = useState(dataSaver)
  const [every, setEvery] = useState(speedEvery)
  return (
    <section className="settings" onKeyDown={arrowFocus}>
      <PageBar title={t('settings.playback')} onBack={back} />
      <div className="head">
        <p className="muted">{t('playback.deviceOnly')}</p>
      </div>
      <div className="card">
        <ul className="rows">
          <li>
            <label className="setting">
              <input
                type="checkbox"
                autoFocus
                checked={autoplay}
                onChange={(e) => {
                  setAutoplay(e.target.checked)
                  setAutoplayOn(e.target.checked)
                }}
              />{' '}
              {t('playback.autoplay')}
            </label>
            <p className="muted">
              {t('playback.autoplayHint', { seconds: COUNTDOWN })}
            </p>
          </li>
          <li>
            <label className="setting">
              <input
                type="checkbox"
                checked={compatible}
                onChange={(e) => {
                  setCompatible(e.target.checked)
                  setOn(e.target.checked)
                }}
              />{' '}
              {t('playback.compatible')}
            </label>
            <p className="muted">{t('playback.compatibleHint')}</p>
          </li>
          <li>
            {/* Buttons, not a select: a select keeps the D-pad's arrows
            (focus.ts), so focus could never leave it. */}
            <div className="setting">
              <span id="saver">{t('playback.dataSaver')}</span>
              <div role="group" aria-labelledby="saver" className="choice">
                {(
                  [
                    ['auto', t('playback.automatic')],
                    ['on', t('playback.on')],
                    ['off', t('playback.off')],
                  ] as const
                ).map(([v, name]) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={saver === v}
                    onClick={() => {
                      setDataSaver(v)
                      setSaver(v)
                    }}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </div>
            <p className="muted">
              {t('playback.saverHint', {
                state: t(dataSaverOn() ? 'playback.onNow' : 'playback.offNow'),
                net: netReport(netInfo()),
              })}
            </p>
          </li>
          <li>
            <div className="setting">
              <span id="speed">{t('playback.speed')}</span>
              <div role="group" aria-labelledby="speed" className="choice">
                {(
                  [
                    ['30m', t('playback.every30m')],
                    ['2h', t('playback.every2h')],
                    ['1d', t('playback.everyDay')],
                    ['off', t('playback.off')],
                  ] as const
                ).map(([v, name]) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={every === v}
                    onClick={() => {
                      setSpeedEvery(v)
                      setEvery(v)
                    }}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </div>
            <p className="muted">{t('playback.speedHint')}</p>
          </li>
          <li>
            <label className="setting">
              <input
                type="checkbox"
                checked={raw}
                onChange={(e) => {
                  setRaw(e.target.checked)
                  setRawOn(e.target.checked)
                }}
              />{' '}
              {t('playback.raw')}
            </label>
            <p className="muted">{t('playback.rawHint')}</p>
          </li>
        </ul>
      </div>
    </section>
  )
}
