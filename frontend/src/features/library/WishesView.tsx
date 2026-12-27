// The Library home's wishes: the Wishes button (admins see the open count), the
// Wishes view (?wishes) with its add field and the admin's answers, the empty
// search's offer and Home's answered-wish lines. Every one hides while the
// gateway has no answer (an old one: 404). Decisions in wishes.ts.
import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { authed } from '../../shared/api'
import { ErrorView, State } from '../../shared/ErrorView'
import { httpError, toAppError } from '../../shared/errors'
import { tvOn } from '../../shared/settings'
import { tunnelFetch, tunnelJson } from '../../shared/tunnel'
import type { Member } from '../../generated/members'
import { useHousehold } from '../households/household'
import { memberNames } from '../households/memberNames'
import { useTunnel, useTunnelQuery } from './art'
import {
  Declined,
  Done,
  Open,
  WISHES,
  answerKey,
  answerLine,
  answered,
  dismiss,
  dismissedIds,
  openCount,
  sortWishes,
  stateLabel,
  wishActions,
  wishText,
  wishUrl,
  wishesOn,
  type Wish,
} from './wishes'
import { locale, t } from '../../shared/i18n'
import { storageFailed } from '../../shared/stored'

const useWishes = () => useTunnelQuery<Wish[]>(WISHES)

function useWho() {
  const { me, current } = useHousehold()
  return { me: me?.userId, admin: current?.role === 'admin' }
}

/** A write, then a fresh list; rejects with the gateway's error. */
function useWrite() {
  const { gatewayId, pc } = useTunnel()
  const qc = useQueryClient()
  return async (
    method: 'POST' | 'PUT' | 'DELETE',
    url: string,
    body?: unknown,
  ) => {
    if (method === 'DELETE') {
      const r = await tunnelFetch(pc, url, { method })
      if (r.status !== 204) throw httpError('tunnel', r.status, url)
    } else await tunnelJson(pc, url, body, method)
    await qc.invalidateQueries({ queryKey: ['tunnel', gatewayId, WISHES] })
  }
}

export function WishesButton({
  open,
  onToggle,
}: {
  open: boolean
  onToggle: () => void
}) {
  const all = useWishes()
  const count = openCount(all.data, useWho().admin)
  if (!wishesOn(all.data)) return null
  return (
    <button
      type="button"
      className="icon-btn wishes-btn"
      aria-label={
        count ? t('wishes.withOpen', { n: count }) : t('wishes.wishes')
      }
      title={t('wishes.wishes')}
      aria-expanded={open}
      onClick={onToggle}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.5 6.6 19.5l1.2-6-4.5-4.2 6.1-.7z" />
      </svg>
      {count && <span className="count">{count.toLocaleString(locale)}</span>}
    </button>
  )
}

/** The empty search's "Wish for '<term>'": adds it and opens the Wishes view. */
export function WishFor({ term }: { term: string }) {
  const navigate = useNavigate()
  const all = useWishes()
  const write = useWrite()
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  if (!wishesOn(all.data) || tvOn()) return null
  const wish = async () => {
    setBusy(true)
    try {
      await write('POST', WISHES, { text: term })
      void navigate({ to: '.', search: { wishes: true }, replace: true })
    } catch (e) {
      setMsg(toAppError(e).message)
    }
    setBusy(false)
  }
  return (
    <div className="state-actions">
      <button type="button" disabled={busy} onClick={() => void wish()}>
        {t('wishes.wishFor', { term })}
      </button>
      {msg && (
        <p className="error" role="alert">
          {msg}
        </p>
      )}
    </div>
  )
}

export function WishesView() {
  const all = useWishes()
  const members = useQuery({
    queryKey: ['members'],
    queryFn: () => authed<Member[]>('/members'),
  })
  const names = members.data && memberNames(members.data)
  const tv = tvOn()
  if (all.error && !all.data) return <ErrorView error={toAppError(all.error)} />
  if (!all.data)
    return (
      <div
        className="ph ph-line"
        role="status"
        aria-label={t('library.loading')}
      />
    )
  return (
    <section className="wishes" aria-label={t('wishes.wishes')}>
      {!tv && <AddWish />}
      {!all.data.length && <State icon="empty" title={t('wishes.none')} />}
      <ul>
        {sortWishes(all.data).map((w) => (
          <WishRow
            key={w.id}
            wish={w}
            name={names?.get(w.userId) ?? ''}
            tv={tv}
          />
        ))}
      </ul>
    </section>
  )
}

function AddWish() {
  const write = useWrite()
  const [input, setInput] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return // a repeated Enter: the gateway keeps duplicates
    const v = wishText(input)
    if ('error' in v) return setMsg(v.error)
    setMsg('')
    setBusy(true)
    try {
      await write('POST', WISHES, v)
      setInput('')
    } catch (err) {
      setMsg(toAppError(err).message)
    }
    setBusy(false)
  }
  return (
    <form onSubmit={(e) => void add(e)}>
      <input
        aria-label={t('wishes.inputLabel')}
        placeholder={t('wishes.placeholder')}
        value={input}
        onChange={(e) => setInput(e.target.value)}
      />
      <button type="submit" disabled={busy}>
        {t('wishes.wish')}
      </button>
      {msg && (
        <p className="error" role="alert">
          {msg}
        </p>
      )}
    </form>
  )
}

function WishRow({
  wish,
  name,
  tv,
}: {
  wish: Wish
  name: string
  tv: boolean
}) {
  const { me, admin } = useWho()
  const write = useWrite()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const can = tv ? null : wishActions(wish, me, admin)
  const run = async (method: 'PUT' | 'DELETE', body?: unknown) => {
    setBusy(true)
    setMsg('')
    try {
      await write(method, wishUrl(wish.id), body)
      setNote('')
    } catch (e) {
      setMsg(toAppError(e).message)
    }
    setBusy(false)
  }
  const set = (state: string) =>
    void run('PUT', { state, ...(note.trim() && { note: note.trim() }) })
  return (
    <li className="wish" aria-label={wish.text}>
      <p>
        <b>{wish.text}</b>{' '}
        <span className={`chip ${wish.state}`}>{stateLabel(wish.state)}</span>
      </p>
      <p className="muted">{[name, wish.note].filter(Boolean).join(' · ')}</p>
      {can && (
        <p className="wish-actions">
          {can.answer && (
            <>
              <input
                aria-label={t('wishes.noteOn', { text: wish.text })}
                placeholder={t('wishes.note')}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <button type="button" disabled={busy} onClick={() => set(Done)}>
                {t('wishes.done')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => set(Declined)}
              >
                {t('wishes.decline')}
              </button>
            </>
          )}
          {can.reopen && (
            <button type="button" disabled={busy} onClick={() => set(Open)}>
              {t('wishes.reopen')}
            </button>
          )}
          {can.remove && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run('DELETE')}
            >
              {t(admin ? 'wishes.delete' : 'wishes.withdraw')}
            </button>
          )}
        </p>
      )}
      {msg && (
        <p className="error" role="alert">
          {msg}
        </p>
      )}
    </li>
  )
}

const store = () => {
  try {
    return localStorage
  } catch (e) {
    storageFailed('read', 'streamiq.wishes.dismissed.', e)
    return null
  }
}

/** Home's lines: the user's own done or declined wishes, until dismissed here. */
export function WishNews() {
  const { gatewayId } = useTunnel()
  const all = useWishes()
  const { me } = useWho()
  const [dismissed, setDismissed] = useState(() => {
    const s = store()
    return s ? dismissedIds(s, gatewayId) : []
  })
  const lines = answered(all.data, me, dismissed)
  if (!lines.length) return null
  const hide = (key: string) => {
    const s = store()
    setDismissed(
      s ? dismiss(s, gatewayId, key, all.data ?? []) : [...dismissed, key],
    )
  }
  return (
    <ul className="wish-news" aria-label={t('wishes.answered')}>
      {lines.map((w) => (
        <li key={w.id}>
          <span>
            {answerLine(w)}
            {w.note && <span className="muted"> · {w.note}</span>}
          </span>
          <button type="button" onClick={() => hide(answerKey(w))}>
            {t('wishes.dismiss')}
          </button>
        </li>
      ))}
    </ul>
  )
}
