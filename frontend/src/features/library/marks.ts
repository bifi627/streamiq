// "Mark as watched" / "Mark as unwatched": which of them a title offers, and
// what each saves in Jellyfin (Resume lists only "position > 0 and not played",
// so either takes it off Continue watching). The gateway's watch history keeps
// its views and gets none.
import { toAppError } from '../../shared/errors.ts'
import { inProgress, playable, WATCHED, type Item } from './items.ts'

export type Mark = 'watched' | 'unwatched'

/** What a playable item (movie, episode, video) can be marked: watched unless
 * it is, unwatched once in progress or watched. */
export function marks(i: Item): Mark[] {
  if (!playable(i)) return []
  if (i.UserData?.Played) return ['unwatched']
  return inProgress(i) ? ['watched', 'unwatched'] : ['watched']
}

/** The user data a mark saves; watched carries the date, as at the player's end
 * (NextUp skips a played episode without one). */
export const markData = (mark: Mark, now: Date) =>
  mark === 'watched'
    ? { ...WATCHED, LastPlayedDate: now.toISOString() }
    : { Played: false, PlaybackPositionTicks: 0 }

/** Saves a mark; '' once saved, else the error message (nothing shown changes). */
export async function saveMark(save: () => Promise<unknown>): Promise<string> {
  try {
    await save()
    return ''
  } catch (e) {
    return toAppError(e).message
  }
}
