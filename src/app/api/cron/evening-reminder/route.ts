import { NextResponse } from 'next/server';
import { Resend } from 'resend';
import { supabaseAdmin } from '../../../../lib/cron-supabase';
import {
    DEFAULT_REPORTING_TIMEZONE,
    getReportingWindow,
} from '../../../../utils/reporting-window';

const CRON_SECRET = process.env.CRON_SECRET;
const RESEND_API_KEY = process.env.RESEND_API_KEY || 're_123456789';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

const resend = new Resend(RESEND_API_KEY);

interface ReminderFirmRow {
    id: string;
    timezone?: string | null;
    daily_reporting_enabled?: boolean | null;
}

interface PendingTaskRow {
    id: string;
    staff_id: string | null;
    title: string;
    client: { name: string } | { name: string }[] | null;
}

export async function GET(request: Request) {
    if (CRON_SECRET) {
        const authHeader = request.headers.get('authorization');
        if (authHeader !== `Bearer ${CRON_SECRET}`) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }
    }

    if (!RESEND_API_KEY || RESEND_API_KEY === 're_123456789') {
        return NextResponse.json({ error: 'Missing RESEND_API_KEY' }, { status: 500 });
    }

    try {
        const now = new Date();
        console.log(`[EVENING_REMINDER] Starting execution at ${now.toISOString()}`);

        const { data: firms, error: firmsError } = await supabaseAdmin
            .from('firms')
            .select('id, timezone, daily_reporting_enabled')
            .eq('is_active', true);

        if (firmsError) throw firmsError;

        const enabledFirms = ((firms || []) as ReminderFirmRow[]).filter(
            (firm) => firm.daily_reporting_enabled !== false
        );

        if (enabledFirms.length === 0) {
            return NextResponse.json({ message: 'No firms have daily reporting enabled.' });
        }

        const results: Array<{
            email: string;
            status: 'sent' | 'failed';
            taskCount?: number;
            error?: string;
        }> = [];

        for (const firm of enabledFirms) {
            const firmTimezone = firm.timezone || DEFAULT_REPORTING_TIMEZONE;
            const window = getReportingWindow(now, firmTimezone, 'active_cycle');

            // Fetch active tasks created before 6:00 PM local time and not closed since 6:00 AM
            const { data: pendingTasks, error: tasksError } = await supabaseAdmin
                .from('tasks')
                .select('id, staff_id, title, client:clients(name)')
                .eq('firm_id', firm.id)
                .not('status', 'in', '(filed_completed,scheduled)')
                .not('staff_id', 'is', null)
                .lt('created_at', window.creationCutoffUtc.toISOString())
                .or(
                    `last_closure_at.is.null,last_closure_at.lt.${window.cycleStartUtc.toISOString()}`
                );

            if (tasksError) {
                console.error(`[EVENING_REMINDER] Error fetching tasks for firm ${firm.id}:`, tasksError);
                continue;
            }

            if (!pendingTasks || pendingTasks.length === 0) continue;

            const staffTasks = new Map<string, PendingTaskRow[]>();
            for (const task of pendingTasks as PendingTaskRow[]) {
                if (!task.staff_id) continue;
                const list = staffTasks.get(task.staff_id) || [];
                list.push(task);
                staffTasks.set(task.staff_id, list);
            }

            const staffIds = Array.from(staffTasks.keys());
            if (staffIds.length === 0) continue;

            // Partners are exempt from daily reporting reminders
            const { data: staffProfiles, error: staffError } = await supabaseAdmin
                .from('users')
                .select('id, full_name, email')
                .eq('firm_id', firm.id)
                .in('id', staffIds)
                .eq('is_active', true)
                .neq('role', 'partner');

            if (staffError) {
                console.error(`[EVENING_REMINDER] Error fetching staff for firm ${firm.id}:`, staffError);
                continue;
            }

            if (!staffProfiles || staffProfiles.length === 0) continue;

            // Process sequentially to respect Resend rate limits
            for (const staff of staffProfiles) {
                try {
                    const tasks = staffTasks.get(staff.id) || [];
                    if (tasks.length === 0) continue;

                    let taskListHtml = '<ul style="padding-left: 20px;">';
                    tasks.slice(0, 5).forEach((task) => {
                        const clientRecord = Array.isArray(task.client)
                            ? task.client[0]
                            : task.client;
                        const clientName = clientRecord?.name || 'Unknown Client';
                        taskListHtml += `<li style="margin-bottom: 8px;"><strong>${task.title}</strong> - ${clientName}</li>`;
                    });
                    if (tasks.length > 5) {
                        taskListHtml += `<li><em>...and ${tasks.length - 5} more active tasks.</em></li>`;
                    }
                    taskListHtml += '</ul>';

                    const html = `
                        <div style="font-family: sans-serif; color: #333; max-width: 600px; margin: 0 auto; line-height: 1.6;">
                            <h2 style="color: #ea580c;">Evening Work Closure Reminder</h2>
                            <p>Hi ${staff.full_name},</p>
                            <p>It's 6:00 PM. You have <strong>${tasks.length} active tasks</strong> that haven't been updated today. Please log in to CAControl to provide a quick status update (Progress, Blocked, or Waiting on Client) to complete your Daily Closure.</p>
                            ${taskListHtml}
                            <p style="margin-top: 24px;">
                                <a href="https://cacontrol.online/dashboard" style="background-color: #ea580c; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; font-weight: bold;">Log in to CAControl</a>
                            </p>
                            <p style="font-size: 12px; color: #666; margin-top: 30px;">
                                This is an automated reminder. Please ensure all your work is accurately reflected in the system.
                            </p>
                        </div>
                    `;

                    await resend.emails.send({
                        from: 'CAControl <no-reply@cacontrol.online>',
                        to: staff.email,
                        subject: 'Action Required: Daily Work Closure',
                        html,
                    });

                    results.push({ email: staff.email, status: 'sent', taskCount: tasks.length });
                    await new Promise((resolve) => setTimeout(resolve, 500));
                } catch (err: unknown) {
                    const errMessage = err instanceof Error ? err.message : 'Failed to send email';
                    console.error(`[EVENING_REMINDER] Error emailing ${staff.email}:`, err);
                    results.push({ email: staff.email, status: 'failed', error: errMessage });
                }
            }
        }

        return NextResponse.json({ success: true, processed: results.length, results });
    } catch (error: unknown) {
        const message =
            error instanceof Error ? error.message : 'Unexpected evening reminder error';
        console.error('[EVENING_REMINDER_CRITICAL]', error);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}
