import { metric } from '@vercel/functions';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { deliverDailyBriefingNotification, generateDailyBriefing } from '@/lib/briefing';
import { runDiscoveryWithLock } from '@/lib/discovery';
import { runReminders } from '@/lib/reminders';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

function isAuthorizedCron(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return request.headers.get('authorization') === `Bearer ${secret}`;
}

export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const startedAt = performance.now();
  try {
    const locked = await runDiscoveryWithLock('scheduled');
    if (locked.locked) {
      metric('cron.daily', 1, { outcome: 'locked' });
      return NextResponse.json({ ok: false, locked: true, error: locked.error }, { status: 409 });
    }

    const reminders = await runReminders();
    const row = await generateDailyBriefing({ scanRunId: locked.scanRun?.id });
    const { briefing, deliveries } = await deliverDailyBriefingNotification(row);

    metric('cron.daily', 1, { outcome: locked.discovery.status });
    metric('cron.daily.duration_ms', performance.now() - startedAt);

    return NextResponse.json({
      ok: true,
      scanRun: locked.scanRun,
      discovery: locked.discovery,
      reminders,
      briefingDate: briefing.briefing_date,
      deliveries,
    });
  } catch (error) {
    metric('cron.daily', 1, { outcome: 'error' });
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}
