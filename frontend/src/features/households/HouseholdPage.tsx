import { useContext, useRef, useState } from 'react'
import { useLocation, useNavigate } from '@tanstack/react-router'
import { signOut } from '@firebase/auth'
import { auth } from '../../shared/firebase'
import { renameHousehold } from '../../shared/api'
import { describe, toAppError } from '../../shared/errors'
import { ErrorView } from '../../shared/ErrorView'
import { arrowFocus } from '../../shared/focus'
import { EditableTitle } from '../../shared/EditableTitle'
import { Menu } from '../../shared/Menu'
import { Tile } from '../../shared/Tile'
import { useBack } from '../../shared/slots'
import {
  householdLabel,
  SetMeContext,
  useCreate,
  useHousehold,
} from './household'
import { DeleteHousehold } from './DeleteHousehold'
import { Invites } from './Invites'
import { AddByCode, JoinCodeBox } from './JoinByCode'
import { Members } from './Members'
import { PageBar } from '../../shared/PageBar'
import { Activity } from '../activity/Activity'
import { t, tNodes } from '../../shared/i18n'

// /settings/household: the active household (each page load acts in one):
// Members, (admin) Invites and Activity tiles; Rename and Delete in the title
// row's ⋮.
export function Household() {
  const { me, current } = useHousehold()
  const setMe = useContext(SetMeContext)
  // An admin names the household: shown at once, here and on the overview.
  // null = renamed; else the error to show in the form.
  async function rename(name: string) {
    try {
      const stored = await renameHousehold(name)
      if (me)
        setMe({
          ...me,
          memberships: me.memberships.map((m) =>
            m.id === me.tenantId ? { ...m, name: stored } : m,
          ),
        })
      return null
    } catch (e) {
      const x = toAppError(e)
      return x.context.status === 400
        ? t('error.nameInvalid')
        : describe(x).message
    }
  }
  return (
    <section className="household" onKeyDown={arrowFocus}>
      <Title rename={rename} />
      <div className="tiles">
        <Tile title={t('household.membersTitle')} open>
          <Members />
        </Tile>
        {current?.role === 'admin' && (
          <Tile title={t('household.invites')}>
            <Invites />
            <AddByCode />
          </Tile>
        )}
        <ActivityTile />
      </div>
    </section>
  )
}

// Opened by /activity's redirect (#activity); loads only once opened, as it
// opens a tunnel per gateway, and stays mounted (filters kept) after closing.
function ActivityTile() {
  const deep = useLocation().hash === 'activity'
  const [seen, setSeen] = useState(deep)
  return (
    <Tile
      title={t('activity.title')}
      open={deep}
      wide
      onOpen={(o) => o && setSeen(true)}
    >
      {seen && <Activity />}
    </Tile>
  )
}

// The title row: Back to the overview, the name, and for an admin ⋮ → Rename
// (turns the title into the rename form) and Delete.
function Title({
  rename,
}: {
  rename: (name: string) => Promise<string | null>
}) {
  const { current } = useHousehold()
  const navigate = useNavigate()
  const back = useBack(() =>
    navigate({ to: '/settings/households', replace: true }),
  )
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const menu = useRef<HTMLButtonElement>(null)
  const admin = current?.role === 'admin'
  return (
    <>
      <PageBar
        onBack={back}
        title={
          current ? (
            <EditableTitle
              title={householdLabel(current)}
              editing={renaming && admin}
              name={current.name ?? ''}
              label={t('household.name')}
              hint={t('name.stored')}
              rename={rename}
              onClose={() => {
                setRenaming(false)
                menu.current?.focus() // the form had it: keep the D-pad's place
              }}
            />
          ) : (
            t('nav.household')
          )
        }
        actions={
          admin && (
            <Menu
              label={t('household.actions')}
              actions={[
                { label: t('name.rename'), run: () => setRenaming(true) },
                {
                  label: t('household.deleteAction'),
                  run: () => setDeleting(true),
                },
              ]}
              button={menu}
            />
          )
        }
      />
      {deleting && current && (
        <DeleteHousehold
          household={current}
          onClose={() => setDeleting(false)}
        />
      )}
    </>
  )
}

// Signed in, in no household: sign-up makes none. Shell shows this in place
// of every page but Settings and /join. The join code (an admin adds this account),
// and off a TV also: create one (as its admin), or open an invite link someone sent.
// Each reloads into the household it leads to.
export function NoHousehold({ tv }: { tv: boolean }) {
  const [link, setLink] = useState('')
  const { err, busy, create } = useCreate()
  // A whole link (…/join#<token>) or the bare token.
  const token = link.trim().split('#').pop() ?? ''

  return (
    <section className="card join" onKeyDown={arrowFocus}>
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M3 11l9-7 9 7M5 10v10h14V10" />
      </svg>
      <h1>{t('household.noneTitle')}</h1>
      <p className="muted">
        {t('household.noneText')}{' '}
        {tv ? t('household.noneTv') : t('household.noneWeb')}
      </p>
      <JoinCodeBox />
      {tv ? (
        <p className="muted">
          {tNodes('household.noneTvStart', {
            url: (
              <b key="url">
                {new URL('/settings/households', location.origin).href}
              </b>
            ),
          })}
        </p>
      ) : (
        <>
          {err && <ErrorView error={err} />}
          <div className="actions">
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={create}
            >
              {t('household.createOne')}
            </button>
          </div>
          <form
            className="actions"
            onSubmit={(e) => {
              e.preventDefault()
              if (token) location.assign(`/join#${encodeURIComponent(token)}`) // base64url: unchanged
            }}
          >
            <input
              autoFocus // not on Create: one stray OK would make a household
              aria-label={t('household.inviteLink')}
              placeholder={t('household.pasteInvite')}
              value={link}
              onChange={(e) => setLink(e.target.value)}
            />
            <button type="submit" disabled={!token}>
              {t('household.open')}
            </button>
          </form>
        </>
      )}
      <button type="button" className="link" onClick={() => signOut(auth)}>
        {t('settings.signOut')}
      </button>
    </section>
  )
}
