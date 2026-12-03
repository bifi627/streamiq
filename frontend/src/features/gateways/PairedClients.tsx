import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  listClients,
  removeClient,
  renameClient,
  type Client,
  type Gateway,
} from './api'
import { toAppError } from '../../shared/errors'
import { EditableName } from '../../shared/EditableName'
import { Tile } from '../../shared/Tile'
import {
  clientRenameMessage,
  clientsMessage,
  clientsNote,
  profileLine,
  removeOutcome,
} from './list'
import { locale, t } from '../../shared/i18n'

// The gateway's paired clients (a member sees only its own) over the shared tunnel
// session, loaded each time the section opens. Removing one ends its sessions;
// removing this browser closes the tunnel, and the page offers Pair again.
export function PairedClients({
  g,
  unpaired,
  onRemovedSelf,
  footer,
}: {
  g: Gateway
  unpaired: boolean
  onRemovedSelf: () => void
  footer?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<Client[] | null>(null)
  const [msg, setMsg] = useState<string | null>(null) // the load's error
  const [actMsg, setActMsg] = useState<string | null>(null) // a Remove's
  const summary = useRef<HTMLElement>(null)
  const live = open && g.online && !unpaired
  useEffect(() => {
    if (!live) return
    let on = true
    listClients(g.id)
      .then((l) => {
        if (!on) return
        setList(l)
        setMsg(null)
        setActMsg(null)
      })
      .catch((x) => {
        if (on) setMsg(clientsMessage(toAppError(x)))
      })
    return () => {
      on = false
    }
  }, [live, g.id])
  const note = clientsNote({
    online: g.online,
    unpaired,
    msg: msg ?? actMsg,
    loaded: list !== null,
  })
  const shown = g.online && !unpaired ? list : null

  // null = renamed; else the error to show in the form.
  async function rename(c: Client, name: string) {
    try {
      const stored = await renameClient(g.id, c.keyFp, name)
      setList(
        (l) =>
          l && l.map((x) => (x.keyFp === c.keyFp ? { ...x, name: stored } : x)),
      )
      setActMsg(null) // a failed Remove's line is stale now
      return null
    } catch (x) {
      return clientRenameMessage(toAppError(x))
    }
  }

  async function remove(c: Client) {
    if (
      !confirm(
        c.self
          ? t('gateways.removeSelf')
          : t('gateways.removeClient', { name: c.name }),
      )
    )
      return
    let err = null
    try {
      await removeClient(g.id, c.keyFp)
    } catch (x) {
      err = toAppError(x)
    }
    const o = removeOutcome(err, c.self)
    setActMsg(o.msg)
    if (!o.done) return
    if (o.done === 'self') onRemovedSelf()
    if (o.done === 'row')
      setList((l) => l && l.filter((x) => x.keyFp !== c.keyFp))
    // The focused Remove is gone: keep the D-pad's place, as Rename does.
    summary.current?.focus()
  }

  return (
    <Tile
      title={t('gateways.pairedClients')}
      onOpen={setOpen}
      summaryRef={summary}
    >
      {note && <p role="status">{note}</p>}
      {shown?.length === 0 && <p>{t('gateways.noClients')}</p>}
      {!!shown?.length && (
        <ul className="clients">
          {shown.map((c) => (
            <li key={c.keyFp}>
              <EditableName
                name={c.name}
                label={t('gateways.clientName')}
                rename={(n) => rename(c, n)}
              >
                <span>
                  {c.name}
                  {c.self && <b>{t('gateways.thisBrowser')}</b>}
                  {t('gateways.pairedOn', {
                    date: new Date(c.addedAt).toLocaleDateString(locale),
                  })}
                </span>
              </EditableName>
              <button type="button" className="link" onClick={() => remove(c)}>
                {t('gateways.remove')}
              </button>
              <small className="profile">{profileLine(c.profile)}</small>
            </li>
          ))}
        </ul>
      )}
      {footer}
    </Tile>
  )
}
