import { metric } from '@vercel/functions';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { isRequestAuthenticated } from '@/lib/auth';
import { generateDailyBriefing } from '@/lib/briefing';
import { runDiscoveryWithLock } from '@/lib/discovery';
import { runReminders } from '@/lib/reminders';

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  if (!isRequestAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const startedAt = performance.now();
  try {
    const lockedResult = await runDiscoveryWithLock('manual');
    if (lockedResult.locked) {
      metric('scan.completed', 1, { trigger: 'manual', outcome: 'locked' });
      return NextResponse.json(
        {
          ok: false,
          locked: true,
          error: lockedResult.error,
          activeRun: lockedResult.activeRun,
        },
        { status: 409 }
      );
    }

    const reminders = await runReminders();
    const briefing = await generateDailyBriefing({ scanRunId: lockedResult.scanRun?.id });

    metric('scan.completed', 1, { trigger: 'manual', outcome: lockedResult.discovery.status });
    metric('scan.duration_ms', performance.now() - startedAt, { trigger: 'manual' });

    return NextResponse.json({
      ok: true,
      scanRun: lockedResult.scanRun,
      discovery: lockedResult.discovery,
      reminders,
      briefing,
    });
  } catch (error) {
    metric('scan.completed', 1, { trigger: 'manual', outcome: 'error' });
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}
