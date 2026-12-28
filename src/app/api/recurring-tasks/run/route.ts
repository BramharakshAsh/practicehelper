import { NextResponse } from 'next/server';
import { supabaseAdmin } from '../../../../lib/cron-supabase';
import { runRecurringTaskEngine } from '../../../../services/recurring-task-engine';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

/**
 * Authenticated endpoint allowing partners and managers to manually trigger
 * or dry-run preview a single recurring task rule within their own firm.
 */
export async function POST(request: Request) {
  try {
    const authHeader = request.headers.get('authorization');
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      return NextResponse.json({ error: 'Missing authorization token' }, { status: 401 });
    }

    const { data: authData, error: authError } = await supabaseAdmin.auth.getUser(token);
    if (authError || !authData.user) {
      return NextResponse.json({ error: 'Invalid or expired session' }, { status: 401 });
    }

    const { data: userProfile, error: profileError } = await supabaseAdmin
      .from('users')
      .select('id, firm_id, role, is_active')
      .eq('id', authData.user.id)
      .single();

    if (profileError || !userProfile || !userProfile.is_active) {
      return NextResponse.json({ error: 'User profile not found or inactive' }, { status: 403 });
    }

    if (!['partner', 'manager'].includes(userProfile.role)) {
      return NextResponse.json(
        { error: 'Only partners and managers can trigger recurring task rules' },
        { status: 403 }
      );
    }

    const body = await request.json().catch(() => null);
    const ruleId = typeof body?.ruleId === 'string' ? body.ruleId.trim() : '';
    const dryRun = Boolean(body?.dryRun);

    if (!ruleId) {
      return NextResponse.json({ error: 'ruleId is required' }, { status: 400 });
    }

    const summary = await runRecurringTaskEngine({
      trigger: 'manual',
      ruleId,
      firmId: userProfile.firm_id,
      dryRun,
    });

    if (summary.rulesEvaluated === 0) {
      return NextResponse.json({ error: 'Recurring rule not found for your firm' }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      ...summary,
      result: summary.results[0] || null,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[RECURRING_MANUAL_RUN_ERROR]', message);
    return NextResponse.json({ error: 'Failed to execute recurring task rule' }, { status: 500 });
  }
}
