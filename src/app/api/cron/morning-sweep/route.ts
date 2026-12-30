import { NextResponse } from 'next/server';
import { supabaseAdmin } from '../../../../lib/cron-supabase';
import { calculateLiveHealthScore, HealthScoreTask } from '../../../../utils/healthScore';
import {
    DEFAULT_REPORTING_TIMEZONE,
    DEFAULT_UNREPORTED_LOCK_THRESHOLD,
    getReportingWindow,
} from '../../../../utils/reporting-window';

const CRON_SECRET = process.env.CRON_SECRET;

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

interface SweepFirmRow {
    id: string;
    timezone?: string | null;
    daily_reporting_enabled?: boolean | null;
    unreported_days_lock_threshold?: number | null;
}

export async function GET(request: Request) {
    if (CRON_SECRET) {
        const authHeader = request.headers.get('authorization');
        if (authHeader !== `Bearer ${CRON_SECRET}`) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }
    }

    try {
        const now = new Date();
        console.log(`[MORNING_SWEEP] Starting execution at ${now.toISOString()}`);

        const { data: firms, error: firmsError } = await supabaseAdmin
            .from('firms')
            .select('id, timezone, daily_reporting_enabled, unreported_days_lock_threshold')
            .eq('is_active', true);

        if (firmsError) {
            console.error('[MORNING_SWEEP] Error fetching firms:', firmsError);
            throw firmsError;
        }

        const todayStr = now.toISOString().split('T')[0];
        const summary = {
            firmsProcessed: 0,
            firmsReportingDisabled: 0,
            tasksMarkedUnreported: 0,
            staffPenalized: 0,
            staffLocked: 0,
        };

        for (const firm of (firms || []) as SweepFirmRow[]) {
            try {
                const firmTimezone = firm.timezone || DEFAULT_REPORTING_TIMEZONE;
                const reportingEnabled = firm.daily_reporting_enabled !== false;
                const lockThreshold =
                    firm.unreported_days_lock_threshold ?? DEFAULT_UNREPORTED_LOCK_THRESHOLD;

                // Partners are always exempt from reporting requirements
                const { data: partnerRows, error: partnerError } = await supabaseAdmin
                    .from('users')
                    .select('id')
                    .eq('firm_id', firm.id)
                    .eq('role', 'partner');

                if (partnerError) {
                    console.error(`[MORNING_SWEEP] Error fetching partners for firm ${firm.id}:`, partnerError);
                    continue;
                }

                const partnerUserIds = new Set<string>(
                    (partnerRows || []).map((row) => row.id)
                );

                // 1. Mark unreported tasks & apply staff penalties only when reporting is enabled
                if (!reportingEnabled) {
                    summary.firmsReportingDisabled++;
                } else {
                    const sweepWindow = getReportingWindow(now, firmTimezone, 'completed_sweep');
                    console.log(
                        `[MORNING_SWEEP] Firm ${firm.id} (${firmTimezone}) cutoff created_at < ${sweepWindow.creationCutoffUtc.toISOString()}, last_closure_at < ${sweepWindow.cycleEndUtc.toISOString()}`
                    );

                    const { data: candidateTasks, error: tasksError } = await supabaseAdmin
                        .from('tasks')
                        .select('id, staff_id')
                        .eq('firm_id', firm.id)
                        .not('status', 'in', '(filed_completed,scheduled)')
                        .not('staff_id', 'is', null)
                        .lt('created_at', sweepWindow.creationCutoffUtc.toISOString())
                        .or(
                            `last_closure_at.is.null,last_closure_at.lt.${sweepWindow.cycleEndUtc.toISOString()}`
                        );

                    if (tasksError) {
                        console.error(`[MORNING_SWEEP] Error fetching tasks for firm ${firm.id}:`, tasksError);
                        continue;
                    }

                    const unreportedTasks = (candidateTasks || []).filter(
                        (task) => task.staff_id && !partnerUserIds.has(task.staff_id)
                    );

                    if (unreportedTasks.length > 0) {
                        const taskIds = unreportedTasks.map((task) => task.id);
                        const { error: updateTasksError } = await supabaseAdmin
                            .from('tasks')
                            .update({ is_unreported: true })
                            .in('id', taskIds);

                        if (updateTasksError) {
                            console.error(
                                `[MORNING_SWEEP] Error updating is_unreported for firm ${firm.id}:`,
                                updateTasksError
                            );
                        } else {
                            summary.tasksMarkedUnreported += taskIds.length;
                        }

                        const staffMissedSet = new Set<string>(
                            unreportedTasks.map((task) => task.staff_id as string)
                        );
                        const missedStaffIds = Array.from(staffMissedSet);

                        const { data: staffRows, error: staffError } = await supabaseAdmin
                            .from('users')
                            .select('id, unreported_days_count')
                            .eq('firm_id', firm.id)
                            .in('id', missedStaffIds)
                            .neq('role', 'partner');

                        if (staffError) {
                            console.error(
                                `[MORNING_SWEEP] Error fetching missed staff for firm ${firm.id}:`,
                                staffError
                            );
                        } else if (staffRows) {
                            for (const staffUser of staffRows) {
                                const newCount = (staffUser.unreported_days_count || 0) + 1;
                                const shouldBlock = newCount >= lockThreshold;

                                const { error: userUpdateError } = await supabaseAdmin
                                    .from('users')
                                    .update({
                                        unreported_days_count: newCount,
                                        login_blocked: shouldBlock,
                                    })
                                    .eq('id', staffUser.id);

                                if (userUpdateError) {
                                    console.error(
                                        `[MORNING_SWEEP] Error updating user penalty ${staffUser.id}:`,
                                        userUpdateError
                                    );
                                    continue;
                                }

                                const { error: staffMirrorError } = await supabaseAdmin
                                    .from('staff')
                                    .update({
                                        unreported_days_count: newCount,
                                        login_blocked: shouldBlock,
                                    })
                                    .eq('user_id', staffUser.id);

                                if (staffMirrorError) {
                                    console.error(
                                        `[MORNING_SWEEP] Error mirroring penalty to staff for user ${staffUser.id}:`,
                                        staffMirrorError
                                    );
                                }

                                summary.staffPenalized++;
                                if (shouldBlock) summary.staffLocked++;
                            }
                        }
                    }
                }

                // 2. Calculate Firm & Staff Health Scores using the shared formula
                const { data: activeTaskRows, error: activeTasksError } = await supabaseAdmin
                    .from('tasks')
                    .select('staff_id, status, is_unreported, due_date, status_updated_at')
                    .eq('firm_id', firm.id)
                    .not('status', 'in', '(filed_completed,scheduled)');

                if (activeTasksError) {
                    console.error(
                        `[MORNING_SWEEP] Error fetching active tasks for health score in firm ${firm.id}:`,
                        activeTasksError
                    );
                    continue;
                }

                const activeTasks = (activeTaskRows || []) as HealthScoreTask[];
                if (activeTasks.length === 0) {
                    summary.firmsProcessed++;
                    continue;
                }

                const firmHealth = calculateLiveHealthScore(activeTasks, {
                    reportingEnabled,
                    partnerUserIds,
                    referenceDate: now,
                });

                const { error: firmHealthError } = await supabaseAdmin
                    .from('daily_firm_health')
                    .upsert(
                        {
                            firm_id: firm.id,
                            date: todayStr,
                            ...firmHealth,
                        },
                        { onConflict: 'firm_id, date' }
                    );

                if (firmHealthError) {
                    console.error(
                        `[MORNING_SWEEP] Error upserting daily_firm_health for firm ${firm.id}:`,
                        firmHealthError
                    );
                }

                // Group active tasks by assigned staff member
                const staffTasksMap = new Map<string, HealthScoreTask[]>();
                for (const task of activeTasks) {
                    if (!task.staff_id) continue;
                    const existing = staffTasksMap.get(task.staff_id) || [];
                    existing.push(task);
                    staffTasksMap.set(task.staff_id, existing);
                }

                for (const [staffId, staffTasks] of Array.from(staffTasksMap.entries())) {
                    try {
                        const staffReportingEnabled =
                            reportingEnabled && !partnerUserIds.has(staffId);
                        const staffHealth = calculateLiveHealthScore(staffTasks, {
                            reportingEnabled: staffReportingEnabled,
                            referenceDate: now,
                        });

                        const { error: staffHealthError } = await supabaseAdmin
                            .from('daily_staff_health')
                            .upsert(
                                {
                                    firm_id: firm.id,
                                    user_id: staffId,
                                    date: todayStr,
                                    ...staffHealth,
                                },
                                { onConflict: 'user_id, date' }
                            );

                        if (staffHealthError) {
                            console.error(
                                `[MORNING_SWEEP] Error upserting daily_staff_health for staff ${staffId}:`,
                                staffHealthError
                            );
                        }
                    } catch (staffErr) {
                        console.error(
                            `[MORNING_SWEEP] Error calculating health for staff ${staffId}:`,
                            staffErr
                        );
                    }
                }

                summary.firmsProcessed++;
            } catch (firmErr) {
                console.error(`[MORNING_SWEEP] Error processing firm ${firm.id}:`, firmErr);
            }
        }

        return NextResponse.json({
            success: true,
            message: 'Morning sweep completed successfully.',
            summary,
        });
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Unexpected morning sweep error';
        console.error('[MORNING_SWEEP_CRITICAL]', error);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}
