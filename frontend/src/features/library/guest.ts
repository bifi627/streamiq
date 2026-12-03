// Guest mode: the gateway couldn't make this user's own Jellyfin viewer,
// so the session plays as the shared one. null = no banner (own viewer, or an
// older gateway that doesn't say).
import { t, type MessageKey } from '../../shared/i18n.ts'
export function guestNotice(
  s: { viewer?: { shared?: boolean; reason?: string } } | null, // GatewayStatus
  admin: boolean,
): string | null {
  if (s?.viewer?.shared !== true) return null
  const why = REASONS[s.viewer.reason ?? ''] // unknown code (newer gateway): no reason
  return [
    why ? t('guest.profileWhy', { why: t(why) }) : t('guest.profile'),
    t(admin ? 'guest.admin' : 'guest.member'),
  ].join(' ')
}

// GET /streamiq/status viewer.reason codes (docs/protocol.md).
const REASONS: Record<string, MessageKey> = {
  'admin-refused': 'guest.adminRefused',
  'no-admin': 'guest.noAdmin',
  failed: 'guest.failed',
}
