import { useState, type FormEvent } from 'react'
import { signOut } from '@firebase/auth'
import { auth } from '../../shared/firebase'
import { deleteAccount, householdLabel, setHousehold } from '../../shared/api'
import { describe, toAppError } from '../../shared/errors'
import { Dialog } from '../../shared/Dialog'
import { useHousehold } from '../households/household'
import {
  CONFIRM_WORD,
  confirmedDelete,
  deleteRefusal,
  householdsGone,
} from './accountDeletion'

// Settings → Account → Delete account. After the API deletes it, signing out
// reloads the page as on Sign out (App), so the sign-in page comes up.
export function DeleteAccount({ onClose }: { onClose: () => void }) {
  const gone = householdsGone(useHousehold().me?.memberships ?? [])
  const [typed, setTyped] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    try {
      await deleteAccount()
      setHousehold(null)
      await signOut(auth)
    } catch (x) {
      const a = toAppError(x)
      setErr(deleteRefusal(a.context.status) ?? describe(a).message)
      setBusy(false)
    }
  }
  return (
    // Open until the answer is in: a refusal must reach the user.
    <Dialog title="Delete account" onClose={() => busy || onClose()}>
      <form onSubmit={submit}>
        <p>
          This deletes your StreamIQ account and your membership in every
          household. It can't be undone.
        </p>
        {gone.length > 0 && (
          <>
            <p>You're their last member, so these households go too:</p>
            <ul>
              {gone.map((m) => (
                <li key={m.id}>{householdLabel(m)}</li>
              ))}
            </ul>
          </>
        )}
        <label>
          Type {CONFIRM_WORD} to confirm
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoFocus
            autoComplete="off"
          />
        </label>
        {err && (
          <p className="error" role="alert">
            {err}
          </p>
        )}
        <button
          type="submit"
          className="primary wide"
          disabled={busy || !confirmedDelete(typed)}
        >
          Delete account
        </button>
      </form>
    </Dialog>
  )
}
