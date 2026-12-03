import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  listLibraries,
  rescanLibrary,
  setLibraryExtras,
  setLibraryOnline,
  type Gateway,
  type Library,
  useGatewayStatus,
} from './api'
import { toAppError } from '../../shared/errors'
import { Tile } from '../../shared/Tile'
import {
  librariesMessage,
  libraryStatus,
  nextLibrariesAsk,
  rescanPending,
  rescanSeen,
  type LibraryAction,
} from './libraryList'
import { t, tNodes } from '../../shared/i18n'

// A managed Jellyfin's libraries (admin, paired browser), read live from
// Jellyfin over the shared tunnel once the tile opens; polled only while a
// library scans.
export function Libraries({ g }: { g: Gateway }) {
  const [open, setOpen] = useState(false)
  const [rescan, setRescan] = useState({ id: '', at: 0 })
  const [msg, setMsg] = useState<string | null>(null) // an action's error
  const [pending, setPending] = useState<Record<string, LibraryAction>>({})
  // the offline jail blocks every lookup, whatever a library says
  const jailed =
    useGatewayStatus(g.id, open).data?.jellyfin?.offline === 'enforced'
  const q = useQuery({
    queryKey: ['libraries', g.id],
    queryFn: async () => {
      const list = await listLibraries(g.id)
      setRescan((r) => rescanSeen(r, list))
      return list
    },
    enabled: open,
    refetchInterval: (x) =>
      nextLibrariesAsk(
        x.state.data,
        x.state.status === 'error',
        rescan.at,
        Date.now(),
      ),
    gcTime: 0,
    refetchOnWindowFocus: false, // a retry would open a tunnel
    refetchOnReconnect: false,
    retry: false,
  })

  async function act(
    id: string,
    what: LibraryAction,
    run: () => Promise<unknown>,
  ) {
    setPending((p) => ({ ...p, [id]: what }))
    setMsg(null)
    try {
      await run()
      if (what === 'rescan') setRescan({ id, at: Date.now() })
    } catch (x) {
      setMsg(librariesMessage(toAppError(x)))
    }
    await q.refetch()
    setPending((p) => {
      const next = { ...p }
      delete next[id]
      return next
    })
  }

  const note = q.error
    ? librariesMessage(toAppError(q.error))
    : q.data
      ? null
      : t('gateways.loadingLower')
  return (
    <Tile title={t('gateways.libraries')} onOpen={setOpen}>
      {note && <p role="status">{note}</p>}
      {msg && <p role="alert">{msg}</p>}
      {q.data?.length === 0 && <p>{t('gateways.noLibraries')}</p>}
      {!!q.data?.length && (
        <>
          <p className="hint muted">{t('gateways.librariesHint')}</p>
          {jailed && (
            <p className="hint muted">
              {tNodes('gateways.jailHint', {
                cmd: <code key="cmd">gateway jellyfin offline off</code>,
              })}
            </p>
          )}
          <ul className="libraries">
            {q.data.map((l) => (
              <LibraryRow
                key={l.id}
                g={g}
                l={l}
                action={pending[l.id]}
                // the last read's time, not Date.now(): render stays pure, and polls continue through the grace
                queued={
                  rescan.id === l.id &&
                  rescanPending(rescan.at, q.dataUpdatedAt)
                }
                jailed={jailed}
                act={act}
              />
            ))}
          </ul>
        </>
      )}
    </Tile>
  )
}

type Act = (
  id: string,
  what: LibraryAction,
  run: () => Promise<unknown>,
) => Promise<void>

function LibraryRow(p: {
  g: Gateway
  l: Library
  action: LibraryAction | undefined
  queued: boolean
  jailed: boolean
  act: Act
}) {
  const { g, l, action, act } = p
  const status = libraryStatus(l, action, p.queued)
  return (
    <li aria-busy={!!action}>
      <div className="lib-head">
        <b>{l.name}</b>
        {status ? (
          <span className="muted">{status}</span>
        ) : (
          <button
            type="button"
            className="link"
            disabled={!!action}
            onClick={() => act(l.id, 'rescan', () => rescanLibrary(g.id, l.id))}
          >
            {t('gateways.rescan')}
          </button>
        )}
      </div>
      {l.scanning && (
        <progress
          max={100}
          value={l.progress}
          aria-label={t('gateways.scanProgress', { name: l.name })}
        />
      )}
      <label>
        <input
          type="checkbox"
          checked={!l.offline}
          disabled={!!action}
          onChange={(e) => {
            const on = e.currentTarget.checked
            void act(l.id, 'online', () => setLibraryOnline(g.id, l.id, on))
          }}
        />{' '}
        {t('gateways.onlineLookups')}
        {action === 'online' ? (
          <span className="muted">{t('gateways.saving')}</span>
        ) : (
          p.jailed &&
          !l.offline && <span className="muted">{t('gateways.noEffect')}</span>
        )}
      </label>
      <label>
        <input
          type="checkbox"
          checked={l.extras === 'on'}
          disabled={!!action}
          onChange={(e) => {
            const on = e.currentTarget.checked
            void act(l.id, 'extras', () => setLibraryExtras(g.id, l.id, on))
          }}
        />{' '}
        {t('gateways.extras')}
        {action === 'extras' ? (
          <span className="muted">{t('gateways.saving')}</span>
        ) : (
          l.extras === 'custom' && (
            <span className="muted">{t('gateways.mix')}</span>
          )
        )}
      </label>
    </li>
  )
}
