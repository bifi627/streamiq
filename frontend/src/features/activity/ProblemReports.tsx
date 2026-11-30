import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { copyText } from '../../shared/clipboard'
import type { Report } from '../../generated/history'
import { loadReports } from './api'
import { memberLabel } from './household'
import {
  copyable,
  gatewayLog,
  gatewaySide,
  kind,
  reportWhen,
  withReports,
} from './reports'

// Activity's problem reports, per gateway that has any: a member's own, an admin's
// the household's. A row opens the report.
export function ProblemReports({
  admin,
  names,
}: {
  admin: boolean
  names: Map<string, string> | undefined
}) {
  const q = useQuery({
    queryKey: ['reports', admin],
    queryFn: () => loadReports(admin),
    retry: false, // each try opens a tunnel per gateway
    refetchOnWindowFocus: false,
  })
  return withReports(q.data ?? []).map((g) => (
    <section
      key={g.id}
      className="reports"
      aria-label={`Problem reports, ${g.name}`}
    >
      <h3>Problem reports · {g.name}</h3>
      {g.reports.map((r) => (
        <details key={r.id}>
          <summary>
            {[
              reportWhen(r),
              admin && memberLabel(r.userId, names),
              r.device || 'Unnamed device',
              kind(r),
            ]
              .filter(Boolean)
              .join(' · ')}
          </summary>
          <Opened report={r} gateway={g.name} />
        </details>
      ))}
    </section>
  ))
}

function Opened({ report, gateway }: { report: Report; gateway: string }) {
  const [copied, setCopied] = useState('')
  return (
    <>
      <pre className="report">{gatewaySide(report, gateway)}</pre>
      <button
        type="button"
        onClick={async () =>
          setCopied(
            (await copyText(copyable(report, gateway)))
              ? 'Copied.'
              : 'Copy blocked: select the text below instead.',
          )
        }
      >
        Copy
      </button>
      {copied && <p role="status">{copied}</p>}
      <pre className="report">{report.text}</pre>
      {gatewayLog(report) && (
        <pre className="report" aria-label="Gateway log">
          {gatewayLog(report)}
        </pre>
      )}
    </>
  )
}
