import { metric } from '@vercel/functions';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { isRequestAuthenticated } from '@/lib/auth';
import { sendNotice } from '@/lib/notify';

export async function POST(request: NextRequest) {
  if (!isRequestAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = (await request.json().catch(() => ({}))) as { type?: string };
    const title =
      body.type === 'briefing'
        ? 'Good Morning! Your OpportunityOS daily report is ready.'
        : 'OpportunityOS Notification Check';
    const text =
      body.type === 'briefing'
        ? 'Test delivery of your 08:00 AM IST Daily Opportunity Briefing.'
        : 'Autonomous alerts are active across your configured notification channels.';

    const results = await sendNotice(
      {
        title,
        body: text,
        url: '/?tab=overview#daily-briefing',
        tag: 'opportunityos-test',
      },
      { notificationType: 'test' }
    );

    const anyOk = results.some((r) => r.ok);
    metric('notifications.test', 1, { outcome: anyOk ? 'sent' : 'unconfigured' });

    if (!anyOk) {
      return NextResponse.json(
        {
          ok: false,
          results,
          error:
            results.length > 0
              ? results.map((r) => `${r.channel}: ${r.detail || 'failed'}`).join(' | ')
              : 'No notification channel is enabled yet. Subscribe this device for Web Push or configure Email/Telegram env vars.',
        },
        { status: 503 }
      );
    }

    return NextResponse.json({ ok: true, results });
  } catch (error) {
    metric('notifications.test', 1, { outcome: 'error' });
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}
