// The player's "Report a problem" entry (and the error screen's "Send report"):
// sends the last 5 minutes to the gateway being played from (sendProblem.ts).
import { useState } from 'react'
import { tunnelJson } from '../../shared/tunnel'
import { playbackReport, sendReport } from '../../shared/sendProblem'
import { run } from '../../shared/diag'
import type { Sent } from '../../shared/problem'
import { noop } from '../../shared/noop'
import type { Setting } from './Controls'

/** A failed send keeps the report: it goes out as the next one's previous run. */
export const KEPT = "Couldn't send: kept for the next report"

export function useReport(pc: RTCPeerConnection): Setting {
  const [sent, setSent] = useState<Sent>('')
  return {
    name: 'Report a problem',
    value: '',
    options: [],
    status: sent === "Couldn't send" ? KEPT : sent,
    pick: noop,
    act: () => {
      if (sent === 'Sending…') return
      setSent('Sending…')
      void sendReport(
        (url, body) => tunnelJson(pc, url, body),
        'playback',
        playbackReport,
      ).then((s) => {
        if (s === "Couldn't send") run.unsent(Date.now())
        setSent(s)
      })
    },
  }
}
