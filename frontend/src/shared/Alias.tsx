import { useId, useState, type FormEvent } from 'react'
import { signOut, updateProfile, type User } from '@firebase/auth'
import { auth } from './firebase'
import { describe, toAppError } from './errors'
import { arrowFocus } from './focus'
import { EditableName } from './EditableName'
import { t } from './i18n'

// The alias other household members see instead of your email: the
// Firebase displayName, set here, never stored by us (no PII in our DB).

async function save(u: User, name: string) {
  try {
    await updateProfile(u, { displayName: name.trim() })
    return null
  } catch (e) {
    return describe(toAppError(e)).message
  }
}

// After sign-up, before the app: until a displayName is set (any device).
export function PickAlias({ user, done }: { user: User; done: () => void }) {
  const google = user.providerData.find((p) => p.providerId === 'google.com')
  const [name, setName] = useState(google?.displayName || user.email || '')
  const [err, setErr] = useState<string | null>(null)
  const hintId = useId()
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const e2 = await save(user, name)
    if (e2) setErr(e2)
    else done()
  }
  return (
    <main className="signin" onKeyDown={arrowFocus}>
      <header>
        <h1 className="wordmark">
          {/* oxlint-disable-next-line streamiq/no-inline-ui-text -- the logo: a brand name, the same in every language */}
          Stream<span>IQ</span>
        </h1>
        <p className="tagline">{t('alias.question')}</p>
        <p className="muted">{t('alias.explain')}</p>
      </header>
      <form onSubmit={submit}>
        <label>
          {t('alias.yourName')}
          <input
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setErr(null)
            }}
            maxLength={100}
            required
            pattern=".*\S.*"
            autoFocus
            aria-describedby={hintId}
          />
        </label>
        <p id={hintId} className="hint muted">
          {t('name.stored')}
        </p>
        {err && (
          <p className="error" role="alert">
            {err}
          </p>
        )}
        <button type="submit" className="primary wide">
          {t('alias.continue')}
        </button>
      </form>
      <p className="switch muted">
        {t('alias.wrongAccount')}{' '}
        <button type="button" className="link" onClick={() => signOut(auth)}>
          {t('settings.signOut')}
        </button>
      </p>
    </main>
  )
}

// Settings → Account: change it later.
export function AliasSetting({ user }: { user: User }) {
  const [name, setName] = useState(user.displayName || user.email || '')
  return (
    <EditableName
      name={name}
      label={t('alias.yourName')}
      hint={t('name.stored')}
      rename={async (n) => {
        const e = await save(user, n)
        if (!e) setName(n)
        return e
      }}
    >
      <span className="setting">
        {t('alias.yourName')} <span className="muted">{name}</span>
      </span>
    </EditableName>
  )
}
