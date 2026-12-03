// /diagnostics: what this client can play, and how good its path to a
// gateway is, as a report to paste into a support request. No email, no IPs.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { PageBar } from '../../shared/PageBar'
import { useBack } from '../../shared/slots'
import { useNavigate } from '@tanstack/react-router'
import {
  diag,
  relayOn,
  relayTlsOn,
  setFlag,
  setRelay,
  snapshot,
  subscribe,
} from '../../shared/diag'
import { copyText } from '../../shared/clipboard'
import { pairInfo, pathLine } from '../../shared/stats'
import { dataSaverOn, untrustedOn } from '../../shared/settings'
import { forcing } from '../pairing/relay'
import { connect } from '../pairing/connect'
import { isKind } from '../../shared/errors'
import { useGateways, withTunnel } from '../gateways/api'
import { diagnosticsReport, sendReport } from '../../shared/sendProblem'
import type { Sent } from '../../shared/problem'
import { describe, probe } from '../player/profile'
import { useHousehold } from '../households/household'
import {
  defaultGateway,
  gatewayLabel,
  relayForcedLine,
  report as reportText,
  throughputLine,
  type Test,
} from './report'
import { noop } from '../../shared/noop'
import { locale } from '../../shared/i18n'

export function DiagnosticsPage() {
  useSyncExternalStore(subscribe, snapshot) // Force relay checkbox, cpu/memory lines
  const [caps, setCaps] = useState('probing…')
  const gateways = useGateways().data ?? []
  const [picked, setGatewayId] = useState('')
  const gatewayId = picked || defaultGateway(gateways)
  const [test, setTest] = useState<Test | null>(null)
  const [running, setRunning] = useState(false)
  const navigate = useNavigate()
  const back = useBack(() => navigate({ to: '/settings', replace: true }))
  const { me } = useHousehold()

  useEffect(() => {
    probe()
      .then((p) => setCaps(describe(p)))
      .catch((e) =>
        setCaps(`probe failed: ${e instanceof Error ? e.message : e}`),
      )
  }, [])

  const gw = gateways.find((g) => g.id === gatewayId)
  const direct = !!gw?.relayOff

  async function run() {
    setRunning(true)
    const lines = [
      `tested: ${new Date().toLocaleString(locale)}`,
      relayForcedLine(
        direct,
        forcing(untrustedOn(), relayOn(), relayTlsOn(), direct),
      ),
    ]
    const show = (failed?: string) => setTest({ lines: [...lines], failed })
    show()
    let step = 'connect (broker → ICE → gateway auth)'
    let close = noop
    diag.relay = ''
    // The broker's `ready` sets diag.relay, also when connect fails after it.
    const relay = () => diag.relay && lines.push(diag.relay)
    try {
      const s = await connect(gatewayId, undefined, undefined, direct).catch(
        (e) => {
          relay()
          if (isKind(e, 'not-paired')) lines.push('paired: no')
          throw e
        },
      )
      close = s.close
      relay()
      lines.push('paired: yes')
      show()
      step = 'path stats'
      lines.push(pathLine(pairInfo(await s.pc.getStats())))
      show()
      step = 'throughput (gateway bursts)'
      const speed = s.speed() // fresh: ignores the cache and the setting
      await Promise.race([
        speed.test(),
        new Promise((r) => setTimeout(r, 60_000)),
      ])
      const mbps = speed.fresh()
      if (!mbps) throw new Error(speed.error() ?? 'timed out')
      lines.push(throughputLine(mbps, dataSaverOn()))
      show()
    } catch (e) {
      show(
        `failed at ${step}: ${e instanceof Error ? e.message : e} (peer: ${diag.pc || 'none'})`,
      )
    } finally {
      close() // ends the session: the gateway records the tunnel
      setRunning(false)
    }
  }

  const report = reportText({
    cpu: diag.cpu,
    memory: diag.memory,
    lastRun: diag.lastRun,
    browser: navigator.userAgent,
    screen: `${screen.width}x${screen.height} @${devicePixelRatio}x, window ${innerWidth}x${innerHeight}`,
    caps,
    test,
    gatewayId,
    gw,
  })

  // The tokens' page layout: Settings' column of cards (.settings).
  return (
    <section className="settings diagnostics">
      <PageBar title="Diagnostics" onBack={back} />
      <div className="head">
        <p className="muted">
          What this browser can play and how it reaches your gateway, as a
          report for a support request. No email, no IPs.
        </p>
        <p className="muted meta">tenant {me?.tenantId}</p>
      </div>

      <div className="card">
        <h2>Connection test</h2>
        <div className="actions">
          {gateways.length > 1 ? (
            // ponytail: a <select> keeps the D-pad's arrows (focus.ts), so
            // only when there is a choice to make.
            <label>
              Gateway{' '}
              <select
                value={gatewayId}
                onChange={(e) => setGatewayId(e.target.value)}
              >
                {gateways.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name ?? g.id} {g.online ? '' : '(offline)'}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <span>Gateway: {gatewayLabel(gw)}</span>
          )}
          <button
            type="button"
            className="primary"
            autoFocus
            // busy, but keeps focus: a disabled button drops the D-pad's place
            aria-disabled={!gatewayId || running}
            onClick={() => gatewayId && !running && run()}
          >
            {running ? 'Testing…' : 'Test connection'}
          </button>
          <ForceRelay direct={direct} />
        </div>
      </div>

      <ReportCard report={report} gatewayId={gatewayId} />
    </section>
  )
}

// The forced-relay toggles; a gateway with its relay off has none to test.
function ForceRelay({ direct }: { direct: boolean }) {
  if (direct)
    return (
      <span className="muted">
        Relay: off for this gateway (direct connections only)
      </span>
    )
  return (
    <>
      <label>
        <input
          type="checkbox"
          checked={relayOn()}
          onChange={(e) => setRelay(e.target.checked)}
        />{' '}
        Force relay (TURN)
      </label>
      <label>
        <input
          type="checkbox"
          checked={relayTlsOn()}
          onChange={(e) => setFlag('relayTls', e.target.checked)}
        />{' '}
        Force relay over TLS (443)
      </label>
    </>
  )
}

// The report: copied, or sent to the selected gateway as a problem report.
function ReportCard({
  report,
  gatewayId,
}: {
  report: string
  gatewayId: string
}) {
  const [copied, setCopied] = useState('')
  const [sent, setSent] = useState<Sent>('')
  const copy = async () =>
    setCopied(
      (await copyText(report))
        ? 'Copied.'
        : 'Copy blocked: select the text below instead.', // insecure origin / old TV
    )

  const sendIt = async () => {
    if (!gatewayId || sent === 'Sending…') return
    setSent('Sending…')
    setSent(
      await sendReport(
        (f) => withTunnel(gatewayId, f),
        'diagnostics',
        (pc) => diagnosticsReport(report, pc),
      ),
    )
  }

  return (
    <div className="card">
      <h2>Report</h2>
      {/* left, under the heading: the D-pad's Down from the test reaches it */}
      <div className="actions">
        <button type="button" onClick={copy}>
          Copy report
        </button>
        {/* Over a tunnel: when the connection is what's broken, Copy stays the way out. */}
        <button type="button" aria-disabled={!gatewayId} onClick={sendIt}>
          Send to gateway
        </button>
      </div>
      {copied && <p role="status">{copied}</p>}
      {sent && <p role="status">{sent}</p>}
      <pre className="report">{report}</pre>
    </div>
  )
}
