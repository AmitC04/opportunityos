import { metric } from '@vercel/functions';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { isRequestAuthenticated } from '@/lib/auth';
import {
  deliverDailyBriefingNotification,
  generateDailyBriefing,
  getLatestBriefing,
} from '@/lib/briefing';
import { db } from '@/lib/db';
import { todayInIST } from '@/lib/dedupe';

export const dynamic = 'force-dynamic';

function nextIstScheduleIso(hourIst: number, minuteIst = 0, now = new Date()): string {
  // Compute current date in IST and next occurrence in UTC ISO
  const todayIst = todayInIST(now);
  const candidateUtc = new Date(`${todayIst}T${String(hourIst).padStart(2, '0')}:${String(minuteIst).padStart(2, '0')}:00+05:30`);
  if (candidateUtc.getTime() <= now.getTime()) {
    return new Date(candidateUtc.getTime() + 86400000).toISOString();
  }
  return candidateUtc.toISOString();
}

export async function GET(request: NextRequest) {
  if (!isRequestAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const today = todayInIST();
    let latest = await getLatestBriefing();
    if (!latest || latest.briefing_date < today) {
      latest = await generateDailyBriefing();
    }

    const client = db();
    const [{ data: scanRuns, error: scanErr }, { data: dateChanges, error: changesErr }] = await Promise.all([
      client.from('scan_runs').select('*').order('started_at', { ascending: false }).limit(10),
      client.from('date_changes').select('*').order('changed_at', { ascending: false }).limit(10),
    ]);

    if (scanErr) throw scanErr;
    if (changesErr) throw changesErr;

    const lastCompleted =
      (scanRuns || []).find((r) => r.status === 'completed' || r.status === 'partial') || null;

    metric('briefing.viewed', 1, { outcome: 'success' });

    return NextResponse.json({
      briefing: latest,
      scanRuns: scanRuns || [],
      lastSuccessfulScan: lastCompleted,
      recentChanges: dateChanges || [],
      schedule: {
        timezone: 'Asia/Kolkata',
        discoveryWindowIst: '07:00 IST (~15m Vercel Hobby window)',
        briefingWindowIst: '08:00 IST (~15m Vercel Hobby window)',
        nextDiscoveryRunAt: nextIstScheduleIso(7, 0),
        nextBriefingRunAt: nextIstScheduleIso(8, 0),
      },
    });
  } catch (error) {
    metric('briefing.viewed', 1, { outcome: 'error' });
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  if (!isRequestAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = (await request.json().catch(() => ({}))) as { notify?: boolean };
    const briefing = await generateDailyBriefing();

    if (body.notify) {
      const { deliveries } = await deliverDailyBriefingNotification(briefing);
      return NextResponse.json({ ok: true, briefing, deliveries });
    }

    return NextResponse.json({ ok: true, briefing });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}
