import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { isRequestAuthenticated } from '@/lib/auth';
import { db } from '@/lib/db';
import { CANDIDATE_PROFILE } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  if (!isRequestAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const client = db();
    const [{ data: logs, error: logErr }, { data: scanRuns, error: scanErr }, { count: pushCount }] =
      await Promise.all([
        client
          .from('notification_logs')
          .select('id, notification_type, channel, title, body, status, detail, sent_at, opportunity_id')
          .order('sent_at', { ascending: false })
          .limit(35),
        client
          .from('scan_runs')
          .select('*')
          .order('started_at', { ascending: false })
          .limit(12),
        client.from('push_subscriptions').select('*', { count: 'exact', head: true }),
      ]);

    if (logErr) throw logErr;
    if (scanErr) throw scanErr;

    return NextResponse.json({
      vapidPublicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '',
      channels: {
        web_push: Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY),
        web_push_subscriptions: pushCount || 0,
        email: Boolean(
          process.env.RESEND_API_KEY &&
            process.env.NOTIFICATION_EMAIL_TO &&
            process.env.NOTIFICATION_EMAIL_FROM
        ),
        telegram: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID),
      },
      integrations: {
        supabase: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY),
        serper: Boolean(process.env.SERPER_API_KEY),
        openai: Boolean(process.env.OPENAI_API_KEY),
        cronSecret: Boolean(process.env.CRON_SECRET),
      },
      candidateProfile: CANDIDATE_PROFILE,
      updateTime: '08:00 AM IST',
      discoveryTime: '07:00 AM IST',
      notificationHistory: logs || [],
      scanHistory: scanRuns || [],
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}
