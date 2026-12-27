// What hls.js does to the buffer, as event lines for a problem report (hls.ts):
// removals by kind, buffered segments, the browser's own evictions, its logger's
// warnings, every range.
import { ranges, type Ranges } from '../../shared/problem.ts'

const s = (n: number) => (Number.isFinite(n) ? n.toFixed(1) : 'end')

/** Names each removal hls.js reports done (BUFFER_FLUSHED): a back-buffer trim
 * (BACK_BUFFER_REACHED before it), a quota eviction (only its logger says so,
 * `quota`), our drop after a seek back (`seekBack`) or any other flush. */
export function removals() {
  let trimTo = NaN
  let dropAt = NaN
  const evicting = new Map<string, number>() // SourceBuffer → evict end, s
  return {
    backBuffer: (end: number) => void (trimTo = end),
    seekBack: (from: number) => void (dropAt = from),
    quota(msg: string) {
      // hls.js 1.7.4: `QuotaExceededError on "video" append sn: 12 - evicting back buffer to 45.000s and retrying`
      const m =
        /QuotaExceededError on "(\w+)".*evicting back buffer to ([\d.]+)s/.exec(
          msg,
        )
      if (m) evicting.set(m[1], Number(m[2]))
    },
    flushed(d: { type: string; start: number; end: number; error?: Error }) {
      const ev = evicting.get(d.type)
      let kind = 'flush'
      if (d.start === 0 && ev !== undefined && Math.abs(d.end - ev) < 0.001) {
        kind = 'quota eviction'
        evicting.delete(d.type)
      } else if (d.start === 0 && d.end === trimTo) kind = 'back-buffer trim'
      else if (d.start === dropAt) kind = 'seek-back drop'
      const failed = d.error ? ` failed (${d.error.message})` : ''
      return `hls ${kind} ${d.type} ${s(d.start)}-${s(d.end)}${failed}`
    },
  }
}

export const buffered = (f: {
  sn: number | 'initSegment'
  type: string
  start: number
  end: number
}) => `hls buffered ${f.type} sn ${f.sn} ${s(f.start)}-${s(f.end)}`

type Range = [start: number, end: number]
const list = (r: Ranges) =>
  Array.from({ length: r.length }, (_, i): Range => [r.start(i), r.end(i)])

/** What of a is not in b; under 0.1 s is a frame at an edge, not an eviction. */
const minus = (a: Range[], b: Range[]) =>
  b
    .reduce(
      (left, [s, e]) =>
        left.flatMap(([from, to]): Range[] => [
          [from, Math.min(to, s)],
          [Math.max(from, e), to],
        ]),
      a,
    )
    .filter(([from, to]) => to - from >= 0.1)

/** Media the browser evicts inside an append: no error, no event, only the
 * ranges before and after tell. Goes on the segment's line (`take`): a TV at its
 * quota evicts with every segment. */
export function evictions() {
  const had = new Map<string, Range[]>() // SourceBuffer → its ranges
  let lost: Range[] = []
  return {
    /** hls.js or the player removed something: not an eviction. */
    removed: (type: string, now: Ranges) => void had.set(type, list(now)),
    appended(type: string, now: Ranges) {
      lost.push(...minus(had.get(type) ?? [], list(now)))
      had.set(type, list(now))
    },
    /** What went since the last call, audio and video as one; '' for nothing. */
    take() {
      const out: Range[] = []
      for (const [from, to] of lost.sort((a, b) => a[0] - b[0])) {
        const last = out[out.length - 1]
        if (last && from <= last[1] + 0.1) last[1] = Math.max(last[1], to)
        else out.push([from, to])
      }
      lost = []
      const each = out.map(([from, to]) => `${s(from)}-${s(to)}`)
      return each.length ? ` · browser evicted ${each.join(' ')}` : ''
    },
  }
}

/** Every range of each SourceBuffer, read now; one removed from its
 * MediaSource throws. */
export function everyRange(sbs: Record<string, { buffered: TimeRanges }>) {
  const each = Object.entries(sbs).map(([k, b]) => {
    try {
      return `${k} ${ranges(b.buffered)}`
    } catch {
      return `${k} gone`
    }
  })
  return `hls ranges: ${each.join(' · ') || 'no SourceBuffer'}`
}

const PER_MINUTE = 10

/** hls.js warnings as event lines: at most PER_MINUTE a minute; a repeat (same
 * text up to its numbers) within the minute is counted, and the counts come out
 * as lines with the first warning after the minute, or on flush(). */
export function warnings() {
  let since = -Infinity
  let logged = 0
  let dropped = 0
  const seen = new Map<string, { msg: string; again: number }>()
  const flush = () => {
    const out = [...seen.values()]
      .filter((w) => w.again)
      .map((w) => `hls warn ×${w.again} more: ${w.msg}`)
    if (dropped) out.push(`hls warn: ${dropped} more not logged`)
    seen.clear()
    logged = 0
    dropped = 0
    return out
  }
  return {
    flush,
    warn(msg: string, now: number) {
      let out: string[] = []
      if (now - since >= 60_000) {
        out = flush()
        since = now
      }
      const key = msg.replace(/\d+(\.\d+)?/g, '#')
      const w = seen.get(key)
      if (w) w.again++
      else if (logged >= PER_MINUTE) dropped++
      else {
        seen.set(key, { msg, again: 0 })
        logged++
        out.push(`hls warn: ${msg}`)
      }
      return out
    },
  }
}
