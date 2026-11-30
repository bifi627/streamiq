// Run: node --test src/features/player/hlslog.test.ts (part of scripts/check.sh).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buffered, everyRange, removals, warnings } from './hlslog.ts'

const tr = (...r: [number, number][]) =>
  ({
    length: r.length,
    start: (i: number) => r[i][0],
    end: (i: number) => r[i][1],
  }) as TimeRanges

test('each removal is one line with its kind and range', () => {
  const r = removals()
  r.backBuffer(90)
  assert.equal(
    r.flushed({ type: 'audiovideo', start: 0, end: 90 }),
    'hls back-buffer trim audiovideo 0.0-90.0',
  )
  assert.equal(
    r.flushed({ type: 'video', start: 120, end: Infinity }),
    'hls flush video 120.0-end',
  )
  r.quota(
    '[buffer-controller]: QuotaExceededError on "audiovideo" append sn: 12 - evicting back buffer to 45.123s and retrying',
  )
  assert.equal(
    r.flushed({ type: 'audiovideo', start: 0, end: 45.1234 }),
    'hls quota eviction audiovideo 0.0-45.1',
  )
  // The eviction is consumed: the same range again is a plain flush.
  assert.equal(
    r.flushed({ type: 'audiovideo', start: 0, end: 45.1234 }),
    'hls flush audiovideo 0.0-45.1',
  )
  assert.equal(
    r.flushed({ type: 'audio', start: 0, end: 0, error: new Error('gone') }),
    'hls flush audio 0.0-0.0 failed (gone)',
  )
})

test('a buffered segment: its number, start and end', () => {
  assert.equal(
    buffered({ sn: 42, type: 'main', start: 252, end: 258.006 }),
    'hls buffered main sn 42 252.0-258.0',
  )
})

test('every range of each SourceBuffer, a detached one named', () => {
  const gone = {
    get buffered(): TimeRanges {
      throw new Error('InvalidStateError')
    },
  }
  assert.equal(
    everyRange({
      video: { buffered: tr([0, 10], [20, 30]) },
      audio: { buffered: tr() },
      text: gone,
    }),
    'hls ranges: video 0.0-10.0 20.0-30.0 · audio none · text gone',
  )
  assert.equal(everyRange({}), 'hls ranges: no SourceBuffer')
})

test('warnings: 10 a minute, a repeat counted, counts out at the next minute', () => {
  const w = warnings()
  const lines: string[] = []
  lines.push(...w.warn('stall at 12.5', 0))
  lines.push(...w.warn('stall at 13.1', 1000)) // same text up to numbers
  lines.push(...w.warn('stall at 14', 2000))
  for (let i = 0; i < 11; i++)
    lines.push(...w.warn(`other ${'x'.repeat(i)}`, 3000))
  assert.equal(lines.length, 10)
  assert.equal(lines[0], 'hls warn: stall at 12.5')
  assert.deepEqual(w.warn('late', 60_000), [
    'hls warn ×2 more: stall at 12.5',
    'hls warn: 2 more not logged',
    'hls warn: late',
  ])
  assert.deepEqual(w.flush(), [])
})
