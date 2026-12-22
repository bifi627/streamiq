// Mark as unwatched: the viewer's own progress and Watched mark cleared in
// Jellyfin (Resume lists only "position > 0 and not played", so it leaves
// Continue watching). The gateway's watch history keeps its views.
import { toAppError } from '../../shared/errors.ts'
import { inProgress, playable, type Item } from './items.ts'

/** A playable item (movie, episode, video) that is in progress or watched. */
export const resettable = (i: Item) =>
  playable(i) && (inProgress(i) || !!i.UserData?.Played)

export const UNWATCHED = { Played: false, PlaybackPositionTicks: 0 }

/** Saves the reset; '' once saved, else the error message (nothing shown changes). */
export async function unwatch(save: () => Promise<unknown>): Promise<string> {
  try {
    await save()
    return ''
  } catch (e) {
    return toAppError(e).message
  }
}
