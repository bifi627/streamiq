// The item page's tags as chips; outside TV mode the Tags button beside the heart
// opens the add field (suggesting the gateway's tags) and each chip's ×. Decisions in tags.ts.
import { useRef, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toAppError } from '../../shared/errors'
import { tvOn } from '../../shared/settings'
import { tunnelJson } from '../../shared/tunnel'
import { useTunnel, useTunnelQuery } from './art'
import type { Item } from './items'
import {
  TAGS,
  addTag,
  customTags,
  inputAfterSave,
  itemTagsUrl,
  removeTag,
  suggestions,
  type Change,
  type Tag,
} from './tags'
import { t } from '../../shared/i18n'

export function Tags({ item }: { item: Item }) {
  const { gatewayId, pc } = useTunnel()
  const qc = useQueryClient()
  const all = useTunnelQuery<Tag[]>(TAGS)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [open, setOpen] = useState(false)
  const queue = useRef(Promise.resolve(false))
  const have = customTags(all.data, item.Id)
  const tv = tvOn()
  if (!have || (tv && !have.length)) return null
  const edit = !tv && open

  const key = ['tunnel', gatewayId, TAGS]
  // The PUT replaces the item's list: build it on the gateway's tags as they are
  // now, not on the cache another member's edit may have outdated.
  // ponytail: a last-write-wins window of one round trip; a per-item add/remove API if it bites.
  const write = async (change: (have: string[], all: Tag[]) => Change) => {
    setBusy(true)
    let saved = false
    try {
      const fresh = await qc.fetchQuery({
        queryKey: key,
        queryFn: () => tunnelJson<Tag[]>(pc, TAGS),
        staleTime: 0,
      })
      const next = change(customTags(fresh, item.Id) ?? [], fresh)
      if ('error' in next) setMsg(next.error)
      else {
        await tunnelJson(pc, itemTagsUrl(item.Id), { tags: next.tags }, 'PUT')
        saved = true
        await qc.invalidateQueries({ queryKey: key })
      }
    } catch (e) {
      setMsg(toAppError(e).message)
    }
    setBusy(false)
    return saved
  }
  // One save at a time, in order: an Add pressed during a save runs after it, not dropped.
  // The message clears on press, not when a queued save starts: that keeps the error of the one before.
  const save = (change: (have: string[], all: Tag[]) => Change) => {
    setMsg('')
    return (queue.current = queue.current.then(() => write(change)))
  }
  const add = async (e: FormEvent) => {
    e.preventDefault()
    const typed = input
    const change = (h: string[], a: Tag[]) =>
      addTag(h, typed, suggestions(a, []))
    const saved = await save(change)
    setInput((now) => inputAfterSave(now, typed, saved))
  }

  return (
    <div className="tags">
      {!tv && (
        <button
          type="button"
          className="tags-toggle"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z" />
            <circle cx="7.5" cy="7.5" r="1.5" />
          </svg>
          {t('tags.tags')}
        </button>
      )}
      {!!have.length && (
        <ul aria-label={t('tags.tags')}>
          {have.map((tag) => (
            <li key={tag} className="chip">
              {tag}
              {edit && (
                <button
                  type="button"
                  aria-label={t('tags.remove', { name: tag })}
                  aria-disabled={busy}
                  onClick={() =>
                    !busy && save((h) => ({ tags: removeTag(h, tag) }))
                  }
                >
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {edit && (
        <form onSubmit={add}>
          <input
            autoFocus
            aria-label={t('tags.add')}
            placeholder={t('tags.add')}
            list="tag-suggestions"
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          <datalist id="tag-suggestions">
            {suggestions(all.data ?? [], have).map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          <button type="submit">{t('tags.addButton')}</button>
        </form>
      )}
      {msg && (
        <p className="error" role="alert">
          {msg}
        </p>
      )}
    </div>
  )
}
