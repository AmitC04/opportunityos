import { metric } from '@vercel/functions';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { isRequestAuthenticated } from '@/lib/auth';
import { db } from '@/lib/db';
import { computeNextReminderDate } from '@/lib/dedupe';
import { USER_STATUSES, type Opportunity, type UserStatus } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!isRequestAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const client = db();

    const [{ data: opportunity, error }, { data: dateChanges }, { data: notifications }] = await Promise.all([
      client.from('opportunities').select('*').eq('id', id).maybeSingle(),
      client
        .from('date_changes')
        .select('*')
        .eq('opportunity_id', id)
        .order('changed_at', { ascending: false })
        .limit(20),
      client
        .from('notification_logs')
        .select('*')
        .eq('opportunity_id', id)
        .order('sent_at', { ascending: false })
        .limit(25),
    ]);

    if (error) throw error;
    if (!opportunity) {
      return NextResponse.json({ error: 'Opportunity not found' }, { status: 404 });
    }

    return NextResponse.json({
      opportunity,
      dateChanges: dateChanges || [],
      notifications: notifications || [],
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!isRequestAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const body = (await request.json()) as {
      archived?: unknown;
      user_status?: unknown;
    };

    const client = db();
    const { data: existing, error: fetchErr } = await client
      .from('opportunities')
      .select(
        'id, archived, verification_status, user_status, application_open_date, application_deadline, exam_date, result_date, reminder_state'
      )
      .eq('id', id)
      .maybeSingle();

    if (fetchErr) throw fetchErr;
    if (!existing) {
      return NextResponse.json({ error: 'Opportunity not found' }, { status: 404 });
    }

    const row = existing as unknown as Opportunity;
    const updates: Record<string, unknown> = {};

    if (body.archived !== undefined) {
      if (typeof body.archived !== 'boolean') {
        return NextResponse.json({ error: 'archived must be a boolean' }, { status: 400 });
      }
      updates.archived = body.archived;
    }

    if (body.user_status !== undefined) {
      if (typeof body.user_status !== 'string' || !USER_STATUSES.includes(body.user_status as UserStatus)) {
        return NextResponse.json({ error: 'Invalid user_status value' }, { status: 400 });
      }
      updates.user_status = body.user_status;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'Provide archived or user_status to update.' }, { status: 400 });
    }

    const nextArchived = typeof updates.archived === 'boolean' ? updates.archived : row.archived;
    const nextUserStatus =
      typeof updates.user_status === 'string' ? (updates.user_status as UserStatus) : row.user_status;

    updates.next_reminder_date = computeNextReminderDate({
      archived: nextArchived,
      verification_status: row.verification_status,
      user_status: nextUserStatus,
      application_open_date: row.application_open_date,
      application_deadline: row.application_deadline,
      exam_date: row.exam_date,
      result_date: row.result_date,
      reminder_state: row.reminder_state,
    });

    const { data: updated, error: updateErr } = await client
      .from('opportunities')
      .update(updates)
      .eq('id', id)
      .select('*')
      .single();

    if (updateErr) throw updateErr;

    metric('opportunities.updated', 1, { outcome: 'success' });
    return NextResponse.json({ ok: true, opportunity: updated });
  } catch (error) {
    metric('opportunities.updated', 1, { outcome: 'error' });
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}
