import { t } from '../../shared/i18n.ts'

/** What the Data saver row says this browser reports: the Network
 * Information API's connection type and save-data flag, or that it has none. */
export const netReport = (net?: { saveData?: boolean; type?: string }) =>
  net
    ? t('playback.net', {
        type: net.type ?? t('playback.netUnknown'),
        saveData: t(net.saveData ? 'playback.netOn' : 'playback.netOff'),
      })
    : t('playback.netNone')
