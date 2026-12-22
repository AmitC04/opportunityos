'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type {
  DateChangeRecord,
  NotificationLogRecord,
  Opportunity,
  UserStatus,
} from '@/lib/types';

const STATUS_LABELS: Record<UserStatus, string> = {
  not_reviewed: 'Not Reviewed',
  interested: 'Interested',
  applied: 'Applied',
  not_interested: 'Not Interested',
  completed: 'Completed',
};

function fmtDate(value: string | null): string {
  if (!value) return 'TBA / Not announced';
  return value;
}

function fmtIst(iso: string | null): string {
  if (!iso) return 'Never';
  try {
    return (
      new Date(iso).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }) + ' IST'
    );
  } catch {
    return iso;
  }
}

export default function OpportunityDetail({ id }: { id: string }) {
  const [opportunity, setOpportunity] = useState<Opportunity | null>(null);
  const [dateChanges, setDateChanges] = useState<DateChangeRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/opportunities/${id}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Failed (${res.status})`);
      setOpportunity(data.opportunity);
      setDateChanges(data.dateChanges || []);
      setNotifications(data.notifications || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  async function updateOpportunity(patch: { user_status?: UserStatus; archived?: boolean }) {
    if (!opportunity) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/opportunities/${opportunity.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Failed (${res.status})`);
      setOpportunity(data.opportunity);
      setToast('Saved status and recalculated reminders.');
      setTimeout(() => setToast(null), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="ops-detail-shell">
        <div className="ops-panel">Loading opportunity record...</div>
      </div>
    );
  }

  if (error || !opportunity) {
    return (
      <div className="ops-detail-shell">
        <Link href="/" className="ops-back-link">
          <ArrowLeft size={16} /> Back to OpportunityOS
        </Link>
        <div className="ops-panel ops-error-box">{error || 'Record not found.'}</div>
      </div>
    );
  }

  return (
    <div className="ops-detail-shell">
      <div className="ops-detail-topbar">
        <Link href="/" className="ops-back-link">
          <ArrowLeft size={16} /> Back to Dashboard
        </Link>
        <span className={`ops-badge ops-badge-${opportunity.verification_status}`}>
          {opportunity.verification_status === 'verified' ? (
            <ShieldCheck size={14} />
          ) : (
            <ShieldAlert size={14} />
          )}
          {opportunity.verification_status.replace(/_/g, ' ')}
        </span>
      </div>

      {toast && <div className="ops-toast-inline">{toast}</div>}
      {error && <div className="ops-error-box">{error}</div>}

      <div className="ops-panel">
        <div className="ops-meta-row">
          <span className="ops-chip">{opportunity.organization || 'Official Organization'}</span>
          <span className="ops-chip">{opportunity.category.replace(/_/g, ' ')}</span>
          {opportunity.subcategory && <span className="ops-chip">{opportunity.subcategory}</span>}
          {opportunity.cycle_year && <span className="ops-chip">Cycle {opportunity.cycle_year}</span>}
          {opportunity.profile_fit_verified && (
            <span className="ops-chip ops-chip-fit">
              <CheckCircle2 size={13} /> 2027 ECE Profile Match
            </span>
          )}
          {opportunity.physical_test_required && (
            <span className="ops-chip ops-chip-warn">Physical Endurance Test Required</span>
          )}
        </div>

        <h1 className="ops-detail-title">{opportunity.title}</h1>
        <p className="ops-detail-summary">{opportunity.summary}</p>

        <div className="ops-status-actions">
          <span className="ops-action-label">Your Tracking Status:</span>
          {(['interested', 'applied', 'not_interested', 'completed'] as UserStatus[]).map((st) => (
            <button
              key={st}
              type="button"
              disabled={saving}
              onClick={() => updateOpportunity({ user_status: st })}
              className={`ops-btn-status ${opportunity.user_status === st ? 'active' : ''}`}
            >
              {STATUS_LABELS[st]}
            </button>
          ))}
          <button
            type="button"
            disabled={saving}
            onClick={() => updateOpportunity({ archived: !opportunity.archived })}
            className="ops-btn-ghost"
          >
            {opportunity.archived ? 'Restore' : 'Archive'}
          </button>
        </div>

        <div className="ops-detail-links">
          <a
            href={opportunity.official_application_url || opportunity.source_url}
            target="_blank"
            rel="noopener noreferrer"
            className="ops-btn-primary"
          >
            Official Application Portal <ExternalLink size={15} />
          </a>
          <a
            href={opportunity.official_notification_url || opportunity.source_url}
            target="_blank"
            rel="noopener noreferrer"
            className="ops-btn-secondary"
          >
            Official Notification Source <ExternalLink size={15} />
          </a>
          {opportunity.source_research_link && (
            <a
              href={opportunity.source_research_link}
              target="_blank"
              rel="noopener noreferrer"
              className="ops-btn-ghost"
            >
              Source Research Chat <ExternalLink size={14} />
            </a>
          )}
        </div>
      </div>

      <div className="ops-detail-grid">
        <div className="ops-panel">
          <h2 className="ops-section-heading">
            <Calendar size={17} /> Verified Dates & Schedule
          </h2>
          <dl className="ops-kv-list">
            <div>
              <dt>Application Opens</dt>
              <dd>{fmtDate(opportunity.application_open_date)}</dd>
            </div>
            <div>
              <dt>Application Deadline</dt>
              <dd>{fmtDate(opportunity.application_deadline)}</dd>
            </div>
            <div>
              <dt>Examination Date</dt>
              <dd>{fmtDate(opportunity.exam_date)}</dd>
            </div>
            <div>
              <dt>Result Date</dt>
              <dd>{fmtDate(opportunity.result_date)}</dd>
            </div>
            <div>
              <dt>Programme Window</dt>
              <dd>
                {opportunity.programme_start_date
                  ? `${opportunity.programme_start_date} to ${opportunity.programme_end_date || 'TBA'}`
                  : 'N/A'}
              </dd>
            </div>
            <div>
              <dt>Date Certainty</dt>
              <dd>{opportunity.date_status}</dd>
            </div>
            <div>
              <dt>Next Reminder</dt>
              <dd>{opportunity.next_reminder_date || 'Paused / Completed'}</dd>
            </div>
            <div>
              <dt>Last Checked</dt>
              <dd>{fmtIst(opportunity.last_verified_at)}</dd>
            </div>
          </dl>
          {opportunity.date_notes && (
            <p className="ops-note-box">
              <strong>Date Notes:</strong> {opportunity.date_notes}
            </p>
          )}
        </div>

        <div className="ops-panel">
          <h2 className="ops-section-heading">
            <CheckCircle2 size={17} /> Eligibility & Compensation
          </h2>
          <dl className="ops-kv-list">
            <div>
              <dt>Branch Eligibility</dt>
              <dd>{opportunity.branch_eligibility || 'Check official notice'}</dd>
            </div>
            <div>
              <dt>2027 Batch Eligibility</dt>
              <dd>{opportunity.graduation_year_eligibility || 'Verify notification cutoff'}</dd>
            </div>
            <div>
              <dt>Location / Mode</dt>
              <dd>{opportunity.location_mode || 'All India'}</dd>
            </div>
            <div>
              <dt>Stipend / Salary</dt>
              <dd>{opportunity.compensation || 'Not disclosed yet'}</dd>
            </div>
          </dl>
          <p className="ops-note-box">
            <strong>Full Criteria:</strong> {opportunity.eligibility_criteria || opportunity.eligibility_summary}
          </p>
        </div>
      </div>

      <div className="ops-detail-grid">
        <div className="ops-panel">
          <h2 className="ops-section-heading">
            <History size={17} /> Official Evidence & Date Changes
          </h2>
          {opportunity.evidence && opportunity.evidence.length > 0 ? (
            <ul className="ops-list-clean">
              {opportunity.evidence.map((ev, i) => (
                <li key={i}>
                  <span className="ops-chip">{ev.field}</span> {ev.quote}
                </li>
              ))}
            </ul>
          ) : (
            <p className="ops-muted">No verbatim evidence stored yet.</p>
          )}

          <h3 className="ops-sub-heading">Detected Date Changes ({dateChanges.length})</h3>
          {dateChanges.length === 0 ? (
            <p className="ops-muted">No schedule revisions detected since import.</p>
          ) : (
            <ul className="ops-list-clean">
              {dateChanges.map((dc) => (
                <li key={dc.id}>
                  <div className="ops-small-meta">
                    <Clock size={12} /> {fmtIst(dc.changed_at)} ·{' '}
                    <a href={dc.source_url} target="_blank" rel="noopener noreferrer">
                      Source
                    </a>
                  </div>
                  <div>
                    Old: {JSON.stringify(dc.old_dates)} → New: {JSON.stringify(dc.new_dates)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="ops-panel">
          <h2 className="ops-section-heading">
            <Bell size={17} /> Notification History ({notifications.length})
          </h2>
          {notifications.length === 0 ? (
            <p className="ops-muted">No reminders dispatched yet for this opportunity.</p>
          ) : (
            <ul className="ops-list-clean">
              {notifications.map((n) => (
                <li key={n.id}>
                  <div className="ops-small-meta">
                    <span className="ops-chip">{n.channel}</span>{' '}
                    <span className={`ops-badge ops-badge-${n.status === 'sent' ? 'verified' : 'needs_review'}`}>
                      {n.status}
                    </span>{' '}
                    {fmtIst(n.sent_at)}
                  </div>
                  <strong>{n.title}</strong>
                  {n.detail && <div className="ops-muted">{n.detail}</div>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
