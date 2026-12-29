'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  CalendarDays,
  CheckCircle2,
  Clock3,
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
  not_reviewed: 'Not reviewed',
  interested: 'Interested',
  applied: 'Applied',
  not_interested: 'Not interested',
  completed: 'Completed',
};

function fmtIst(iso: string | null): string {
  if (!iso) return 'Never';
  try {
    return (
      new Date(iso).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: 'numeric',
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
      setToast('Tracking status updated and reminders recalculated.');
      setTimeout(() => setToast(null), 3200);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="detail-shell">
        <div className="panel">
          <div className="loading-state">
            <span className="loader" />
            Loading opportunity record…
          </div>
        </div>
      </div>
    );
  }

  if (error || !opportunity) {
    return (
      <div className="detail-shell">
        <Link href="/" className="text-button">
          <ArrowLeft size={16} /> Back to Dashboard
        </Link>
        <div className="alert-banner">
          <div>
            <b>Record unavailable</b>
            <p>{error || 'Opportunity not found.'}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="detail-shell">
      <div className="panel-head" style={{ marginBottom: 4 }}>
        <Link href="/" className="text-button">
          <ArrowLeft size={16} /> Back to OpportunityOS
        </Link>
        <span className={opportunity.verification_status === 'verified' ? 'verified-tag' : 'pending-tag'}>
          {opportunity.verification_status === 'verified' ? <ShieldCheck size={14} /> : <ShieldAlert size={14} />}
          {opportunity.verification_status.replace(/_/g, ' ').toUpperCase()}
        </span>
      </div>

      {toast && (
        <div className="toast">
          <CheckCircle2 size={15} />
          {toast}
        </div>
      )}

      <div className="panel">
        <div className="eyebrow">
          {opportunity.organization || 'OFFICIAL SOURCE'} · {opportunity.category.replace(/_/g, ' ')}
          {opportunity.subcategory ? ` · ${opportunity.subcategory}` : ''}
        </div>
        <h1 style={{ font: '800 26px/1.2 Manrope, sans-serif', margin: '0 0 10px' }}>{opportunity.title}</h1>
        <p style={{ color: 'var(--subtext)', lineHeight: 1.6, margin: '0 0 16px' }}>{opportunity.summary}</p>

        <div className="status-pill-row" style={{ marginBottom: 16 }}>
          {(['interested', 'applied', 'not_interested', 'completed'] as UserStatus[]).map((st) => (
            <button
              key={st}
              type="button"
              disabled={saving}
              onClick={() => updateOpportunity({ user_status: st })}
              className={`mini-status-btn ${opportunity.user_status === st ? 'active' : ''}`}
            >
              {STATUS_LABELS[st]}
            </button>
          ))}
          <button
            type="button"
            disabled={saving}
            onClick={() => updateOpportunity({ archived: !opportunity.archived })}
            className="mini-status-btn"
          >
            {opportunity.archived ? 'Restore' : 'Archive'}
          </button>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <a
            href={opportunity.official_application_url || opportunity.source_url}
            target="_blank"
            rel="noreferrer"
            className="primary-btn compact"
          >
            Official Application Portal <ExternalLink size={14} />
          </a>
          <a
            href={opportunity.official_notification_url || opportunity.source_url}
            target="_blank"
            rel="noreferrer"
            className="outline-btn"
          >
            Official Notice <ExternalLink size={13} />
          </a>
          {opportunity.source_research_link && (
            <a
              href={opportunity.source_research_link}
              target="_blank"
              rel="noreferrer"
              className="outline-btn"
            >
              Research Source <ExternalLink size={13} />
            </a>
          )}
        </div>
      </div>

      <div className="detail-grid">
        <div className="panel">
          <div className="panel-head">
            <div>
              <div className="eyebrow">SCHEDULE &amp; DATES</div>
              <h2>Verified timeline</h2>
            </div>
            <CalendarDays size={18} className="subtle-icon" />
          </div>
          <dl className="kv-grid">
            <div>
              <dt>Applications Open</dt>
              <dd>
                {opportunity.application_open_date
                  ? opportunity.date_status === 'tentative'
                    ? `${opportunity.application_open_date} (Tentative — not officially released)`
                    : opportunity.application_open_date
                  : 'Not released yet'}
              </dd>
            </div>
            <div>
              <dt>Application Deadline</dt>
              <dd>
                {opportunity.application_deadline
                  ? opportunity.date_status === 'tentative'
                    ? `${opportunity.application_deadline} (Tentative — not officially released)`
                    : opportunity.application_deadline
                  : 'Not released yet'}
              </dd>
            </div>
            <div>
              <dt>Exam Date</dt>
              <dd>
                {opportunity.exam_date
                  ? opportunity.date_status === 'tentative'
                    ? `${opportunity.exam_date} (Tentative — not officially released)`
                    : opportunity.exam_date
                  : 'Not released yet'}
              </dd>
            </div>
            <div>
              <dt>Result Date</dt>
              <dd>{opportunity.result_date || 'Not released yet'}</dd>
            </div>
            <div>
              <dt>Programme Window</dt>
              <dd>
                {opportunity.programme_start_date
                  ? `${opportunity.programme_start_date} – ${opportunity.programme_end_date || 'Not released yet'}`
                  : 'Not released yet'}
              </dd>
            </div>
            <div>
              <dt>Next Reminder</dt>
              <dd>{opportunity.next_reminder_date || 'None / Completed'}</dd>
            </div>
            <div>
              <dt>Date Certainty</dt>
              <dd>
                {opportunity.date_status === 'confirmed'
                  ? 'Confirmed (Official)'
                  : opportunity.date_status === 'tentative'
                    ? 'Tentative (Official notification not released yet)'
                    : 'Not released yet'}
              </dd>
            </div>
            <div>
              <dt>Last Checked</dt>
              <dd>{fmtIst(opportunity.last_verified_at)}</dd>
            </div>
          </dl>
          {opportunity.date_notes && (
            <p className="micro-note" style={{ fontSize: 11, color: 'var(--subtext)' }}>
              {opportunity.date_notes}
            </p>
          )}
        </div>

        <div className="panel">
          <div className="panel-head">
            <div>
              <div className="eyebrow">PROFILE MATCH</div>
              <h2>Eligibility &amp; compensation</h2>
            </div>
            <CheckCircle2 size={18} className="subtle-icon" />
          </div>
          <dl className="kv-grid">
            <div>
              <dt>Branch Eligibility</dt>
              <dd>{opportunity.branch_eligibility || 'Verify notice'}</dd>
            </div>
            <div>
              <dt>2027 Batch</dt>
              <dd>{opportunity.graduation_year_eligibility || 'Verify cutoff'}</dd>
            </div>
            <div>
              <dt>Location</dt>
              <dd>{opportunity.location_mode || 'All India'}</dd>
            </div>
            <div>
              <dt>Compensation</dt>
              <dd>{opportunity.compensation || 'Not disclosed'}</dd>
            </div>
          </dl>
          <p className="micro-note" style={{ fontSize: 11, color: 'var(--subtext)', lineHeight: 1.5 }}>
            {opportunity.eligibility_criteria || opportunity.eligibility_summary}
          </p>
        </div>
      </div>

      <div className="detail-grid">
        <div className="panel">
          <div className="panel-head">
            <div>
              <div className="eyebrow">PRIMARY EVIDENCE</div>
              <h2>Verified quotes &amp; date changes</h2>
            </div>
            <History size={18} className="subtle-icon" />
          </div>
          <ul className="briefing-list">
            {(opportunity.evidence || []).map((ev, idx) => (
              <li key={idx}>
                <b>{ev.field}</b>
                <small>{ev.quote}</small>
              </li>
            ))}
            {dateChanges.map((dc) => (
              <li key={dc.id}>
                <b>
                  <Clock3 size={12} style={{ verticalAlign: 'text-bottom', marginRight: 5 }} />
                  Date change detected ({fmtIst(dc.changed_at)})
                </b>
                <small>
                  Old: {JSON.stringify(dc.old_dates)} → New: {JSON.stringify(dc.new_dates)}
                </small>
              </li>
            ))}
          </ul>
        </div>

        <div className="panel">
          <div className="panel-head">
            <div>
              <div className="eyebrow">REMINDER LOG</div>
              <h2>Notification history ({notifications.length})</h2>
            </div>
            <Bell size={18} className="subtle-icon" />
          </div>
          {notifications.length === 0 ? (
            <p className="panel-description">No reminders dispatched yet for this opportunity.</p>
          ) : (
            <ul className="briefing-list">
              {notifications.map((n) => (
                <li key={n.id}>
                  <b>
                    [{n.channel}] {n.title}
                  </b>
                  <small>
                    {n.status} · {fmtIst(n.sent_at)} {n.detail ? `· ${n.detail}` : ''}
                  </small>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
