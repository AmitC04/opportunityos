import { metric } from '@vercel/functions';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { isRequestAuthenticated } from '@/lib/auth';
import { db } from '@/lib/db';
import { nextActionableDate, todayInIST } from '@/lib/dedupe';
import type { Opportunity } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  if (!isRequestAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const startedAt = performance.now();
  try {
    const includeArchived = request.nextUrl.searchParams.get('includeArchived') === '1';
    const client = db();

    let query = client.from('opportunities').select('*');
    if (!includeArchived) {
      query = query.eq('archived', false);
    }

    const [{ data, error }, { data: changes, error: changesErr }] = await Promise.all([
      query,
      client
        .from('date_changes')
        .select('id, opportunity_id, old_dates, new_dates, source_url, changed_at')
        .order('changed_at', { ascending: false })
        .limit(20),
    ]);

    if (error) throw error;
    if (changesErr) throw changesErr;

    const today = todayInIST();
    const list = (data || []) as unknown as Opportunity[];

    // Default sort: nearest upcoming actionable date first (Section 10)
    list.sort((a, b) => {
      const aClosed = a.verification_status === 'closed' && !nextActionableDate(a, today);
      const bClosed = b.verification_status === 'closed' && !nextActionableDate(b, today);
      if (aClosed !== bClosed) return aClosed ? 1 : -1;

      const nextA = nextActionableDate(a, today)?.date;
      const nextB = nextActionableDate(b, today)?.date;
      if (nextA && nextB) {
        const cmp = nextA.localeCompare(nextB);
        if (cmp !== 0) return cmp;
      } else if (nextA || nextB) {
        return nextA ? -1 : 1;
      }

      if (a.profile_fit_verified !== b.profile_fit_verified) {
        return a.profile_fit_verified ? -1 : 1;
      }
      return a.title.localeCompare(b.title);
    });

    metric('opportunities.listed', 1, { outcome: 'success' });
    metric('opportunities.duration_ms', performance.now() - startedAt, { outcome: 'success' });

    return NextResponse.json({
      opportunities: list,
      recentChanges: changes || [],
      total: list.length,
    });
  } catch (error) {
    metric('opportunities.listed', 1, { outcome: 'error' });
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}
