import { metric } from '@vercel/functions';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { isRequestAuthenticated } from '@/lib/auth';
import { generateDailyBriefing } from '@/lib/briefing';
import { db } from '@/lib/db';
import { importResearchCatalog } from '@/lib/importer';

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  if (!isRequestAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const startedAt = performance.now();
  try {
    const summary = await importResearchCatalog();
    const { data: scanRun } = await db()
      .from('scan_runs')
      .insert({
        trigger_type: 'import',
        status: summary.errors.length ? 'partial' : 'completed',
        started_at: new Date(Date.now() - Math.round(performance.now() - startedAt)).toISOString(),
        completed_at: new Date().toISOString(),
        sources_scanned: summary.totalSeed,
        records_added: summary.imported,
        records_updated: summary.updated,
        duplicates_skipped: summary.skipped,
        failed_sources: summary.errors,
        summary,
      })
      .select('*')
      .single();

    const briefing = await generateDailyBriefing({ scanRunId: scanRun?.id || null });

    metric('research.imported', 1, { outcome: summary.errors.length ? 'partial' : 'success' });
    return NextResponse.json({ ok: true, summary, scanRun, briefing });
  } catch (error) {
    metric('research.imported', 1, { outcome: 'error' });
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}
