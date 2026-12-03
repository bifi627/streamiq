import { useQuery } from '@tanstack/react-query'
import { t } from '../../shared/i18n'

/** uqr's SVG of url, loaded on demand so the main bundle doesn't carry it; null until then or if loading fails. */
export const useQrSvg = (url: string, label = t('tv.qr')) =>
  useQuery({
    queryKey: ['qr', url, label],
    queryFn: async () => {
      const { renderSVG } = await import('uqr')
      // Fixed black on white with the spec's 4-module quiet zone: phone cameras need the contrast in either theme.
      return renderSVG(url, { border: 4 }).replace(
        '<svg ',
        `<svg role="img" aria-label="${label}" `,
      )
    },
    staleTime: Infinity,
  }).data ?? null
