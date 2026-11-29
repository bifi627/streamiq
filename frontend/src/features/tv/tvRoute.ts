// TV mode decides per route, not per element: a route not listed here is
// TV-off until it's added (a new manage page can't leak onto the TV).
export type TvRoute = 'allow' | 'handoff'

const ALLOWED = ['/settings', '/settings/playback', '/diagnostics', '/gateways']
// Open in no household: the per-device settings and /join (the way in).
const HOMELESS = ['/settings', '/settings/playback', '/join']

export function tvRoute(pathname: string): TvRoute {
  const p = pathname.replace(/\/+$/, '') || '/'
  return p === '/' || p === '/g' || p.startsWith('/g/') || ALLOWED.includes(p)
    ? 'allow'
    : 'handoff'
}

/** What the shell shows in place of the route. `handoff`: the current URL.
 * `noHousehold` in TV mode too: its join code is the TV's way in. */
export type ShellPage = 'outlet' | 'noHousehold' | 'handoff'

export function shellPage(
  pathname: string,
  tv: boolean,
  homeless: boolean,
): ShellPage {
  if (homeless && !HOMELESS.includes(pathname)) return 'noHousehold'
  return tv && tvRoute(pathname) === 'handoff' ? 'handoff' : 'outlet'
}
