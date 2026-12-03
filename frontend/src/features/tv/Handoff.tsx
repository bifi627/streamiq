import { useCanGoBack, useNavigate, useRouter } from '@tanstack/react-router'
import { arrowFocus } from '../../shared/focus'
import { useQrSvg } from './qr'
import { t } from '../../shared/i18n'

/** TV mode's stand-in for a route a TV can't use (tvRoute.ts). */
export function Handoff({ url }: { url: string }) {
  const router = useRouter()
  const canGoBack = useCanGoBack()
  const navigate = useNavigate()
  const qr = useQrSvg(url)
  return (
    <section className="card join handoff" onKeyDown={arrowFocus}>
      <h1>{t('tv.handoffTitle')}</h1>
      <p className="muted">{t('tv.handoffText')}</p>
      {qr && (
        <div className="handoff-qr" dangerouslySetInnerHTML={{ __html: qr }} />
      )}
      <p className="handoff-url">{url}</p>
      <div className="actions">
        <button
          type="button"
          className="primary"
          autoFocus
          onClick={() =>
            canGoBack
              ? router.history.back()
              : navigate({ to: '/', replace: true })
          }
        >
          {t('tv.back')}
        </button>
      </div>
    </section>
  )
}
