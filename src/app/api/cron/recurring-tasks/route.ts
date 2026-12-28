import { NextResponse } from 'next/server';
import { runRecurringTaskEngine } from '../../../../services/recurring-task-engine';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

/**
 * Daily Vercel Cron endpoint for recurring task generation.
 * Fail-closed: always requires CRON_SECRET to be configured and matched.
 * Supports `?dryRun=true` for safe inspection without mutating database state.
 */
export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error('[RECURRING_CRON] CRON_SECRET is not configured');
    return NextResponse.json({ error: 'Server configuration error' }, { status: 500 });
  }

  const authHeader = request.headers.get('authorization');
  if (authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const url = new URL(request.url);
    const dryRun = url.searchParams.get('dryRun') === 'true';
    const summary = await runRecurringTaskEngine({
      trigger: 'cron',
      dryRun,
    });

    console.log('[RECURRING_CRON] Completed:', {
      dryRun: summary.dryRun,
      rulesEvaluated: summary.rulesEvaluated,
      rulesExecuted: summary.rulesExecuted,
      totalTasksCreated: summary.totalTasksCreated,
      totalTasksSkipped: summary.totalTasksSkipped,
    });

    return NextResponse.json({ success: true, ...summary });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[RECURRING_CRON_CRITICAL]', message);
    return NextResponse.json({ error: 'Recurring task execution failed' }, { status: 500 });
  }
}
