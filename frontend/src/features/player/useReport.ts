// The player's "Report a problem" entry: sends the last 5 minutes to the gateway
// being played from (sendProblem.ts).
import { useState } from 'react'
import { tunnelJson } from '../../shared/tunnel'
import { playbackReport, sendReport } from '../../shared/sendProblem'
import type { Sent } from '../../shared/problem'
import { noop } from '../../shared/noop'
import type { Setting } from './Controls'

export function useReport(pc: RTCPeerConnection): Setting {
  const [sent, setSent] = useState<Sent>('')
  return {
    name: 'Report a problem',
    value: '',
    options: [],
    status: sent,
    pick: noop,
    act: () => {
      if (sent === 'Sending…') return
      setSent('Sending…')
      void sendReport(
        (url, body) => tunnelJson(pc, url, body),
        async () => ({ kind: 'playback', text: await playbackReport() }),
      ).then(setSent)
    },
  }
}
