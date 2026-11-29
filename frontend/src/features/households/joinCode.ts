import type { Me } from '../../generated/me'
import { ADMIN_ONLY, describe, type AppError } from '../../shared/errors.ts'

/** The API gives a code 10 minutes: ask for the next one a minute early. */
export const RENEW_MS = 9 * 60_000

/** ms until the code fetched at fetchedAt (epoch ms) is due again; at least a second. */
export const renewIn = (fetchedAt: number, now: number) =>
  Math.max(1000, RENEW_MS - (now - fetchedAt))

/** ABCDEFGH → ABCD-EFGH, read off a TV in two halves. */
export const formatCode = (code: string) =>
  `${code.slice(0, 4)}-${code.slice(4)}`

/** The household a join code got the user into: the first one /me lists, null while none. */
export const joinedHousehold = (me: Pick<Me, 'memberships'> | undefined) =>
  me?.memberships[0]?.id ?? null

/** The confirm page's text for a failed preview or Add. */
export const codeMessage = (e: AppError) =>
  e.context.status === 404
    ? 'This code is unknown, used or expired. Use the code shown now.'
    : e.context.status === 409
      ? 'This account is already a member of this household.'
      : e.context.status === 403
        ? ADMIN_ONLY
        : describe(e).message
