import { supabase } from './supabase';
import { useAuthStore } from '../store/auth.store';
import { Task } from '../types';
import { getReportingWindow } from '../utils/reporting-window';

export class ClosureService {
    async getTasksForClosure(onlyUnreported: boolean = false): Promise<Task[]> {
        const { user, firm } = useAuthStore.getState();
        if (!user || !user.firm_id) return [];

        // Partners and firms with reporting disabled are exempt
        if (user.role === 'partner' || firm?.daily_reporting_enabled === false) {
            return [];
        }

        const window = getReportingWindow(new Date(), firm?.timezone, 'active_cycle');

        let query = supabase
            .from('tasks')
            .select('*, client:clients(name)')
            .eq('firm_id', user.firm_id)
            .eq('staff_id', user.id)
            .not('status', 'in', '(filed_completed,scheduled)');

        if (onlyUnreported) {
            query = query.eq('is_unreported', true);
        } else {
            query = query
                .lt('created_at', window.creationCutoffUtc.toISOString())
                .or(
                    `last_closure_at.is.null,last_closure_at.lt.${window.cycleStartUtc.toISOString()}`
                );
        }

        const { data, error } = await query;

        if (error) {
            console.error('Error fetching closure tasks:', error);
            return [];
        }

        return (data as Task[]) || [];
    }

    async submitClosure(
        task: Task,
        action: 'no_change' | 'blocked' | 'waiting_client' | 'progress',
        remarks: string = '',
        completion_percentage?: number
    ): Promise<void> {
        const { user, firm } = useAuthStore.getState();
        if (!user) throw new Error('Not authenticated');

        if (user.role === 'partner' || firm?.daily_reporting_enabled === false) {
            throw new Error('Daily task reporting is not required for this account.');
        }

        let newStatus = task.status;
        if (action === 'waiting_client') newStatus = 'awaiting_client_data';

        const updateData: Record<string, unknown> = {
            last_closure_at: new Date().toISOString(),
            is_unreported: false,
        };

        if (completion_percentage !== undefined) {
            updateData.completion_percentage = completion_percentage;
        }

        if (newStatus !== task.status) {
            updateData.status = newStatus;
            updateData.status_updated_at = new Date().toISOString();
        }

        // Update task
        const { error } = await supabase
            .from('tasks')
            .update(updateData)
            .eq('id', task.id);

        if (error) throw error;

        // Insert into task_closures table for reporting
        const { error: closureError } = await supabase.from('task_closures').insert({
            task_id: task.id,
            staff_id: user.id,
            firm_id: user.firm_id,
            action_type: action,
            remarks: remarks || null,
            old_status: task.status,
            new_status: newStatus,
            old_completion_percentage: task.completion_percentage || 0,
            new_completion_percentage:
                completion_percentage !== undefined
                    ? completion_percentage
                    : (task.completion_percentage || 0),
        });

        if (closureError) {
            console.error('Error inserting task_closures record:', closureError);
        }

        // Insert task comment (for individual task timeline)
        let commentContent = '';
        switch (action) {
            case 'no_change':
                commentContent = 'Daily Closure: No significant change today.';
                break;
            case 'blocked':
                commentContent = `Daily Closure: Blocked.${remarks ? ' ' + remarks : ''}`;
                break;
            case 'waiting_client':
                commentContent = `Daily Closure: Waiting on Client.${remarks ? ' ' + remarks : ''}`;
                break;
            case 'progress':
                commentContent = `Daily Closure: Progress update.${remarks ? ' ' + remarks : ''}`;
                break;
        }

        // Non-blocking: closure itself already succeeded
        await supabase.from('task_comments').insert({
            task_id: task.id,
            user_id: user.id,
            content: commentContent,
        });
    }
}

export const closureService = new ClosureService();
