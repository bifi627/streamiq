// How this page load chose its gateway, for a problem report. Kept for the whole
// page load: events last 5 minutes, and the report goes out over a tunnel that
// works, so usually after switching away from the gateway in question.
import { startupPick } from '../shell.ts'
import type { Gateway } from '../generated/gateways'

type Listed = Pick<Gateway, 'id' | 'name' | 'online' | 'lastSeenAt'>

const FOREIGN = "not in this household's list"

/** path and last: the opened path and the stored last-used gateway at page load. */
export function startupChoice(path: string, last: string | null) {
  let list: Listed[] | undefined
  const named = (id: string | null) =>
    id === null
      ? 'none'
      : !list
        ? 'unknown'
        : list.some((g) => g.id === id)
          ? id
          : FOREIGN
  return {
    /** The active household's gateways; only the page load's first list counts. */
    listed: (gateways: Listed[]) =>
      void (list ??= gateways.map((g) => ({ ...g }))),
    /** What this page load opens, by its first list; null before that. */
    choice: () => list && startupPick(path, last, list),
    /** The report's lines; now, ids: the last-used gateway and the household's
     * gateways at send time. */
    lines(now: string | null, ids: string[]) {
      const at = [
        `opened: ${path.split(/[?#]/)[0]}`,
        `last used gateway at page load: ${named(last)}`,
      ]
      const after = `last used gateway now: ${now && ids.includes(now) ? now : named(now)}`
      if (!list) return [...at, 'gateway list: never loaded', after]
      const { pick } = startupPick(path, last, list)
      return [
        ...at,
        ...list.map(
          (g) =>
            `gateway at page load: ${g.id} ${JSON.stringify(g.name)} ${g.online ? 'online' : 'offline'} · last seen ${g.lastSeenAt ?? 'never'}`,
        ),
        `picked: ${named(pick?.id ?? null)}${pick ? ` (${pick.why})` : ''}`,
        after,
      ]
    },
  }
}
