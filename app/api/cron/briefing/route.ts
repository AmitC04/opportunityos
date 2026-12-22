import { metric } from '@vercel/functions';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { deliverDailyBriefingNotification, generateDailyBriefing } from '@/lib/briefing';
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
    const reminders = await runReminders();
    const row = await generateDailyBriefing();
    const { briefing, deliveries } = await deliverDailyBriefingNotification(row);

    metric('cron.briefing', 1, { outcome: 'success' });
    metric('cron.briefing.duration_ms', performance.now() - startedAt);

    return NextResponse.json({
      ok: true,
      briefingDate: briefing.briefing_date,
      notificationSentAt: briefing.notification_sent_at,
      deliveries,
      reminders,
    });
  } catch (error) {
    metric('cron.briefing', 1, { outcome: 'error' });
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}
