import type { DailyFirmHealth, Task } from '../types';

/** Max points from non-reporting health score pillars (Deadline 35 + Dependency 20 + Stability 15). */
export const NON_REPORTING_BASE_POINTS = 70;

export type HealthScoreTask = Pick<
    Task,
    'staff_id' | 'status' | 'is_unreported' | 'due_date' | 'status_updated_at'
>;

export interface HealthScoreOptions {
    /** Whether daily reporting discipline is included in the score (defaults to true). */
    reportingEnabled?: boolean;
    /** Partner user IDs whose assigned tasks are exempt from reporting discipline. */
    partnerUserIds?: Set<string>;
    /** Optional deterministic reference date (defaults to current date). */
    referenceDate?: Date;
}

function roundToTwoDecimals(value: number): number {
    return Math.round(value * 100) / 100;
}

/**
 * Calculates a live health score based on an array of active tasks.
 * Applies the 4-pillar calculation algorithm:
 * 1. Reporting Discipline (30pts) — excluded when disabled or no reportable tasks exist
 * 2. Deadline Control (35pts)
 * 3. Client Dependency Aging (20pts)
 * 4. Workload Stability (15pts)
 *
 * When reporting is disabled or exempt, the remaining 70 points are scaled to 0–100%.
 *
 * @param activeTasks Array of active (non-completed, non-scheduled) tasks.
 * @param options Optional toggles for firm reporting settings and partner exemption.
 */
export const calculateLiveHealthScore = (
    activeTasks: HealthScoreTask[],
    options: HealthScoreOptions = {}
): Omit<DailyFirmHealth, 'id' | 'firm_id' | 'date' | 'created_at'> => {
    const { reportingEnabled = true, partnerUserIds, referenceDate } = options;
    const eligibleTasks = activeTasks.filter(
        (task) => task.status !== 'filed_completed' && task.status !== 'scheduled'
    );
    const totalActive = eligibleTasks.length;

    if (totalActive === 0) {
        return {
            total_score: 100,
            reporting_score: reportingEnabled ? 30 : 0,
            deadline_score: 35,
            dependency_score: 20,
            stability_score: 15,
            biggest_impact_factor: 'No active tasks. Firm operations are at zero load.',
        };
    }

    const currentDate = referenceDate ? new Date(referenceDate) : new Date();
    currentDate.setHours(0, 0, 0, 0);

    // Pillar 2: Deadline Control (35 points)
    const overdueTasks = eligibleTasks.filter((task) => {
        const dueDate = new Date(task.due_date);
        dueDate.setHours(0, 0, 0, 0);
        return dueDate.getTime() < currentDate.getTime();
    });
    const overdueCount = overdueTasks.length;
    const deadlineScore = Math.max(0, (1 - overdueCount / totalActive) * 35);

    // Pillar 3: Dependency Aging (20 points)
    const waitingTasks = eligibleTasks.filter((task) => task.status === 'awaiting_client_data');
    let dependencyScore = 20;

    if (waitingTasks.length > 0) {
        let totalDaysWaiting = 0;
        waitingTasks.forEach((task) => {
            if (task.status_updated_at) {
                const statusDate = new Date(task.status_updated_at);
                statusDate.setHours(0, 0, 0, 0);
                const diffTime = Math.abs(currentDate.getTime() - statusDate.getTime());
                const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                totalDaysWaiting += diffDays;
            }
        });
        const avgWaiting = totalDaysWaiting / waitingTasks.length;
        if (avgWaiting >= 6) {
            dependencyScore = 5;
        } else if (avgWaiting >= 3) {
            dependencyScore = 15;
        }
    }

    // Pillar 4: Workload Stability (15 points)
    const stabilityScore = 15;

    // Pillar 1: Reporting Discipline (30 points) — exempt when disabled or for partner tasks
    const reportableTasks = !reportingEnabled
        ? []
        : partnerUserIds && partnerUserIds.size > 0
            ? eligibleTasks.filter((task) => task.staff_id && !partnerUserIds.has(task.staff_id))
            : eligibleTasks;

    const includeReporting = reportingEnabled && reportableTasks.length > 0;
    const unreportedCount = includeReporting
        ? reportableTasks.filter((task) => task.is_unreported).length
        : 0;
    const reportingScore = includeReporting
        ? ((reportableTasks.length - unreportedCount) / reportableTasks.length) * 30
        : 0;

    const rawTotal = includeReporting
        ? reportingScore + deadlineScore + dependencyScore + stabilityScore
        : ((deadlineScore + dependencyScore + stabilityScore) / NON_REPORTING_BASE_POINTS) * 100;
    const totalScore = roundToTwoDecimals(rawTotal);

    let biggestImpact = '';
    if (includeReporting && reportingScore < 20) {
        biggestImpact = `${unreportedCount} task${unreportedCount !== 1 ? 's' : ''} left unreported yesterday.`;
    } else if (deadlineScore < 25) {
        biggestImpact = `${overdueCount} task${overdueCount !== 1 ? 's' : ''} ${overdueCount === 1 ? 'is' : 'are'} currently overdue.`;
    } else if (dependencyScore < 15) {
        biggestImpact = 'High number of tasks stalled waiting on clients.';
    } else {
        biggestImpact = 'Firm operations are controlled and healthy.';
    }

    return {
        total_score: totalScore,
        reporting_score: roundToTwoDecimals(reportingScore),
        deadline_score: roundToTwoDecimals(deadlineScore),
        dependency_score: roundToTwoDecimals(dependencyScore),
        stability_score: stabilityScore,
        biggest_impact_factor: biggestImpact,
    };
};
