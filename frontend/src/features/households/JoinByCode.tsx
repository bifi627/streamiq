import { useEffect, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { authed } from '../../shared/api'
import type { Me } from '../../generated/me'
import type { CodePreview, JoinCode } from '../../generated/invites'
import { toAppError, type AppError } from '../../shared/errors'
import { arrowFocus } from '../../shared/focus'
import { ErrorView } from '../../shared/ErrorView'
import { useQrSvg } from '../tv/qr'
import { householdLabel, switchHousehold, useHousehold } from './household'
import {
  codeMessage,
  formatCode,
  joinedHousehold,
  RENEW_MS,
  renewIn,
} from './joinCode'

// The code lives in the link's fragment, as an invite's token: never in a server log.
const linkFor = (code: string) => `${location.origin}/join-code#${code}`

// The no-household page's way in without typing: this account's join code, for an
// admin to add. /me is polled meanwhile: once a household has the account, it reloads into it.
export function JoinCodeBox() {
  const code = useQuery({
    queryKey: ['join-code'],
    queryFn: () => authed<JoinCode>('/join-codes', { method: 'POST' }),
    // Renewed by the code's age, not a timer from mount (a remount restarts that):
    // staleTime for a TV back from the background, the interval for the rest.
    // Not sooner: each fetch replaces the code an admin may be typing.
    staleTime: RENEW_MS,
    refetchInterval: (q) => renewIn(q.state.dataUpdatedAt, Date.now()),
  })
  const me = useQuery({
    queryKey: ['join-code-me'],
    queryFn: () => authed<Me>('/me'),
    refetchInterval: 3000,
  })
  const joined = joinedHousehold(me.data)
  useEffect(() => {
    if (joined) switchHousehold(joined)
  }, [joined])
  const qr = useQrSvg(
    code.data ? linkFor(code.data.code) : '',
    'QR code of the join code',
  )
  if (code.isError)
    return <ErrorView error={code.error} onRetry={() => void code.refetch()} />
  if (!code.data) return null
  return (
    <div className="pair-box join-code">
      <p>Show this to an admin of the household you want to join:</p>
      {qr && (
        <div className="handoff-qr" dangerouslySetInnerHTML={{ __html: qr }} />
      )}
      <p className="pair-code" aria-label="Join code">
        {formatCode(code.data.code)}
      </p>
      <p className="meta muted">
        They scan it, or type it under Add by code on their Household page.
      </p>
    </div>
  )
}

// The Household page's field (admins): a code read off a TV → its confirm page.
export function AddByCode() {
  const navigate = useNavigate()
  const [code, setCode] = useState('')
  return (
    <form
      className="actions"
      onSubmit={(e) => {
        e.preventDefault()
        void navigate({ to: '/join-code', hash: code.trim() })
      }}
    >
      <input
        aria-label="Join code"
        placeholder="Add by code, e.g. ABCD-EFGH"
        value={code}
        onChange={(e) => setCode(e.target.value)}
      />
      <button type="submit" disabled={!code.trim()}>
        Add by code
      </button>
    </form>
  )
}

// /join-code#<code>: an admin confirms adding the code's account to the current household.
export function JoinCodePage() {
  const code = decodeURIComponent(location.hash.slice(1))
  const { current } = useHousehold()
  const [preview, setPreview] = useState<CodePreview | null>(null)
  const [err, setErr] = useState<AppError | null>(null)
  const [state, setState] = useState<'ask' | 'busy' | 'added'>('ask')
  const body = JSON.stringify({ code })

  useEffect(() => {
    authed<CodePreview>('/join-codes/preview', { method: 'POST', body })
      .then(setPreview)
      .catch((e) => setErr(toAppError(e)))
  }, [body])

  async function add() {
    setState('busy')
    try {
      await authed('/join-codes/add', { method: 'POST', body })
      setState('added')
    } catch (e) {
      setErr(toAppError(e))
      setState('ask')
    }
  }

  const who = preview?.name ?? 'this account'
  const where = current ? householdLabel(current) : 'this household'
  return (
    <section className="card join" onKeyDown={arrowFocus}>
      <h1>Add by join code</h1>
      {err ? (
        <p role="alert">{codeMessage(err)}</p>
      ) : !preview ? (
        <p className="muted">Checking the code…</p>
      ) : preview.member ? (
        <p>
          {who} is already a member of {where}.
        </p>
      ) : state === 'added' ? (
        <p>
          Added {who} to {where}. Their device opens the household by itself.
        </p>
      ) : (
        <>
          <p>
            Add <b>{who}</b> to <b>{where}</b> as a member?
          </p>
          <div className="actions">
            <button
              type="button"
              className="primary"
              autoFocus
              disabled={state === 'busy'}
              onClick={add}
            >
              Add
            </button>
          </div>
        </>
      )}
      <Link to="/settings/household">Back to the household</Link>
    </section>
  )
}
