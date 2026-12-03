// The player's "Report a problem" entry (and the error screen's "Send report"):
// sends the last 5 minutes to the gateway being played from (sendProblem.ts).
import { useState } from 'react'
import { playbackReport, sendReport } from '../../shared/sendProblem'
import { run } from '../../shared/diag'
import type { Sent } from '../../shared/problem'
import { noop } from '../../shared/noop'
import type { Setting } from './Controls'
import { t } from '../../shared/i18n'

// A failed send keeps the report: it goes out as the next one's previous run.
const STATUS = {
  '': '',
  'Sending…': 'player.sending',
  Sent: 'player.sent',
  "Couldn't send": 'player.kept',
} as const

export function useReport(pc: RTCPeerConnection): Setting {
  const [sent, setSent] = useState<Sent>('')
  return {
    name: t('player.report'),
    value: '',
    options: [],
    status: sent && t(STATUS[sent]),
    pick: noop,
    act: () => {
      if (sent === 'Sending…') return
      setSent('Sending…')
      void sendReport((f) => f(pc), 'playback', playbackReport).then((s) => {
        if (s === "Couldn't send") run.unsent(Date.now())
        setSent(s)
      })
    },
  }
}
