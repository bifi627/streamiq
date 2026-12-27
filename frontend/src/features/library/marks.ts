// Marking a title watched / unwatched by hand: in Jellyfin only, the gateway's
// watch history keeps its views and gets none.
import { toAppError } from '../../shared/errors.ts'
import { inProgress, playable, WATCHED, type Item } from './items.ts'

export type Mark = 'watched' | 'unwatched'

/** The marks that would change something; none on a series or folder. */
export function marks(i: Item): Mark[] {
  if (!playable(i)) return []
  if (i.UserData?.Played) return ['unwatched']
  return inProgress(i) ? ['watched', 'unwatched'] : ['watched']
}

/** Watched is dated: NextUp skips a played episode without a date. */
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
