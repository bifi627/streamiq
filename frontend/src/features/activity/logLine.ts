// A gateway log record (slog JSON: time, level, msg, then its attributes) as one
// compact line: local time with ms, level, msg, every other field as key=value.

// One formatter: toLocaleTimeString with options builds one per call (500 lines a report).
const time = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  fractionalSecondDigits: 3,
})
const clock = (at: string) => time.format(new Date(at))

const offset = new Intl.DateTimeFormat(undefined, {
  timeZoneName: 'longOffset',
})

/** The reader's UTC offset at `at` ("GMT+01:00"): the compact lines' clock, which can
 * differ from the sending device's. */
export const zone = (at: string) =>
  offset.formatToParts(new Date(at)).find((p) => p.type === 'timeZoneName')
    ?.value ?? ''

// A string with a space or quote is quoted, so the next key=value stays apart.
const value = (v: unknown) =>
  typeof v === 'string' && !/[\s"]/.test(v) ? v : JSON.stringify(v)

/** One record compact; a line that isn't such a record comes back as it is. */
export function logLine(raw: string) {
  let rec: unknown
  try {
    rec = JSON.parse(raw)
  } catch {
    return raw
  }
  if (typeof rec !== 'object' || rec === null || Array.isArray(rec)) return raw
  const { time, level, msg, ...rest } = rec as Record<string, unknown>
  if (typeof time !== 'string' || Number.isNaN(Date.parse(time))) return raw
  return [
    clock(time),
    level,
    msg,
    ...Object.entries(rest).map(([k, v]) => `${k}=${value(v)}`),
  ]
    .filter((s) => s !== undefined && s !== '')
    .join(' ')
}
