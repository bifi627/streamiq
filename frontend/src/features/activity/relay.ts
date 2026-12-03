import type { Usage } from '../../generated/relayusage'
import { t } from '../../shared/i18n.ts'

/** A removed gateway's bytes still count; its name may be gone. */
export const relayLabel = (u: Usage) =>
  u.removed
    ? t('activity.removedGateway')
    : (u.name ?? t('activity.unnamedGateway'))
