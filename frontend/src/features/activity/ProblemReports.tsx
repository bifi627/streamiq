import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { copyText } from '../../shared/clipboard'
import type { Report } from '../../generated/history'
import { loadReport, loadReports } from './api'
import { memberLabel } from './household'
import {
  copyable,
  gatewayLog,
  gatewaySide,
  kind,
  reportSize,
  reportWhen,
  withReports,
} from './reports'
import { t } from '../../shared/i18n'

// Activity's problem reports, per gateway that has any: a member's own, an admin's
// the household's. A row opens the report, fetched then: the list carries no bodies.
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
      aria-label={t('activity.reportsLabel', {
        name: g.name ?? t('activity.unnamedGateway'),
      })}
    >
      <h3>
        {t('activity.reportsTitle', {
          name: g.name ?? t('activity.unnamedGateway'),
        })}
      </h3>
      {g.reports.map((r) => (
        <Row key={r.id} report={r} gateway={g} admin={admin} names={names} />
      ))}
    </section>
  ))
}

function Row({
  report: r,
  gateway,
  admin,
  names,
}: {
  report: Report
  gateway: { id: string; name: string | null }
  admin: boolean
  names: Map<string, string> | undefined
}) {
  const [open, setOpen] = useState(false)
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        {[
          reportWhen(r),
          admin && memberLabel(r.userId, names),
          r.device || t('activity.unnamedDevice'),
          kind(r),
          reportSize(r),
        ]
          .filter(Boolean)
          .join(' · ')}
      </summary>
      {open && <Loaded id={r.id} gateway={gateway} admin={admin} />}
    </details>
  )
}

function Loaded({
  id,
  gateway,
  admin,
}: {
  id: string
  gateway: { id: string; name: string | null }
  admin: boolean
}) {
  const q = useQuery({
    queryKey: ['report', gateway.id, id, admin],
    queryFn: () => loadReport(gateway.id, admin, id),
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: Infinity, // a stored report never changes
  })
  if (q.isPending) return <p role="status">{t('photos.loading')}</p>
  if (q.isError)
    return (
      <p className="error" role="alert">
        {t('activity.reportFailed', { error: String(q.error) })}
      </p>
    )
  return <Opened report={q.data} gateway={gateway.name} />
}

function Opened({
  report,
  gateway,
}: {
  report: Report
  gateway: string | null
}) {
  const [copied, setCopied] = useState('')
  return (
    <>
      <pre className="report">{gatewaySide(report, gateway)}</pre>
      <button
        type="button"
        onClick={async () =>
          setCopied(
            (await copyText(copyable(report, gateway)))
              ? t('activity.copied')
              : t('activity.copyBlocked'),
          )
        }
      >
        {t('gateways.copy')}
      </button>
      {copied && <p role="status">{copied}</p>}
      <pre className="report">{report.text}</pre>
      {gatewayLog(report) && (
        <pre className="report" aria-label={t('activity.gatewayLog')}>
          {gatewayLog(report)}
        </pre>
      )}
    </>
  )
}
