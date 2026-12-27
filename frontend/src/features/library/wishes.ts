// The Library home's wishes' decisions (WishesView.tsx): a wish is a title a member
// asks the household admin for, kept by the gateway (GET/POST /streamiq/wishes,
// PUT (admin) / DELETE /streamiq/wishes/{id}).
import {
  Declined,
  Done,
  MaxText,
  Open,
  WishesPath,
  type Wish,
} from '../../generated/wishes.ts'
import { t } from '../../shared/i18n.ts'
import { storageFailed } from '../../shared/stored.ts'

export type { Wish }
export const WISHES = WishesPath
export { Declined, Done, Open }

export const wishUrl = (id: string) => `${WISHES}/${encodeURIComponent(id)}`

/** Whether the gateway keeps wishes: no answer yet, or an error before any
 * (a gateway too old answers 404), hides every wish surface. A failed
 * refetch keeps the last answer. */
export const wishesOn = (all: Wish[] | undefined): all is Wish[] => !!all

/** Open ones first, each group newest first. */
export const sortWishes = (all: Wish[]) =>
  [...all].sort(
    (a, b) =>
      Number(b.state === Open) - Number(a.state === Open) ||
      b.createdAt.localeCompare(a.createdAt),
  )

/** The Wishes button's number: admins only, and only when some are open. */
export function openCount(all: Wish[] | undefined, admin: boolean) {
  if (!admin || !all) return null
  return all.filter((w) => w.state === Open).length || null
}

/** A dismissal is of one answer: reopened and answered again, it shows anew. */
export const answerKey = (w: Wish) => `${w.id} ${w.closedAt ?? ''}`

/** Home's lines: the user's own answered wishes, not dismissed in this browser. */
export const answered = (
  all: Wish[] | undefined,
  me: string | undefined,
  dismissed: string[],
) =>
  (all ?? []).filter(
    (w) =>
      w.userId === me && w.state !== Open && !dismissed.includes(answerKey(w)),
  )

export const stateLabel = (state: string) =>
  t(
    state === Done
      ? 'wishes.done'
      : state === Declined
        ? 'wishes.declined'
        : 'wishes.open',
  )

/** Home's line for an answered wish. */
export const answerLine = (w: Wish) =>
  t(w.state === Done ? 'wishes.answerDone' : 'wishes.answerDeclined', {
    text: w.text,
  })

/** The add field's text to send, or why not. */
export function wishText(input: string): { text: string } | { error: string } {
  const text = input.trim()
  if (!text) return { error: t('wishes.empty') }
  if ([...text].length > MaxText)
    return { error: t('wishes.tooLong', { n: MaxText }) }
  return { text }
}

/** What a wish row offers: an admin answers, reopens and deletes any; the
 * requester withdraws their own open one; TV mode none. */
export function wishActions(w: Wish, me: string | undefined, admin: boolean) {
  return {
    answer: admin && w.state === Open,
    reopen: admin && w.state !== Open,
    remove: admin || (w.userId === me && w.state === Open),
  }
}

const dismissedKey = (gatewayId: string) =>
  `streamiq.wishes.dismissed.${gatewayId}`

/** The ids of the gateway's answered wishes dismissed in this browser. */
export function dismissedIds(
  store: Pick<Storage, 'getItem'>,
  gatewayId: string,
): string[] {
  try {
    const v: unknown = JSON.parse(
      store.getItem(dismissedKey(gatewayId)) ?? '[]',
    )
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch (e) {
    storageFailed('read', dismissedKey(gatewayId), e)
    return []
  }
}

/** Adds key (answerKey), keeping only the keys of answers the gateway still has
 * (closed wishes drop after 30 days), so the list doesn't grow forever. */
export function dismiss(
  store: Pick<Storage, 'getItem' | 'setItem'>,
  gatewayId: string,
  key: string,
  all: Wish[],
) {
  const keys = all.map(answerKey)
  const next = [...new Set([...dismissedIds(store, gatewayId), key])].filter(
    (x) => keys.includes(x),
  )
  try {
    store.setItem(dismissedKey(gatewayId), JSON.stringify(next))
  } catch (e) {
    storageFailed('write', dismissedKey(gatewayId), e) // dismissed for this page only
  }
  return next
}
