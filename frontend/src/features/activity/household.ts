import type { Summary as SummaryRow } from '../../generated/history'
import type { TunnelRow } from './tunnels'
import { t } from '../../shared/i18n.ts'

export type { SummaryRow }

/** names: memberNames() of the members endpoint; undefined while it loads. */
export function memberLabel(
  userId: string | null | undefined,
  names: Map<string, string> | undefined,
): string {
  if (!userId) return t('activity.deletedAccount')
  if (!names) return '…'
  return names.get(userId) ?? t('activity.formerMember')
}

/** The rows of one user; '' = everyone. */
export const byMember = (rows: TunnelRow[], userId: string) =>
  userId ? rows.filter((t) => t.userId === userId) : rows

/** The summary's tunnel count follows the table's checkbox: without `all`, no hidden ones. */
export const shownTunnels = (s: SummaryRow, all: boolean) =>
  all ? s.tunnels : s.tunnels - s.hidden

/** An admin's Activity opens on the whole household. */
export const tunnelsPath = (admin: boolean) =>
  admin ? '/streamiq/tunnels?scope=household' : '/streamiq/tunnels'
