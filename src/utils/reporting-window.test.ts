import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    getClosureReportDateKey,
    getReportingWindow,
} from './reporting-window.ts';
import { calculateLiveHealthScore } from './healthScore.ts';

const IST = 'Asia/Kolkata';

// Helper: build UTC Date from IST wall-clock components (IST = UTC + 05:30)
function ist(year: number, month: number, day: number, hour: number, minute = 0, second = 0): Date {
    return new Date(Date.UTC(year, month - 1, day, hour - 5, minute - 30, second));
}

test('active_cycle window opens from 18:00 IST through 05:59 IST next day', () => {
    const beforeEvening = getReportingWindow(ist(2026, 12, 29, 17, 59, 59), IST, 'active_cycle');
    assert.equal(beforeEvening.isClosurePromptOpen, false);
    assert.equal(beforeEvening.cycleStartUtc.toISOString(), ist(2026, 12, 29, 6, 0).toISOString());
    assert.equal(beforeEvening.creationCutoffUtc.toISOString(), ist(2026, 12, 29, 18, 0).toISOString());
    assert.equal(beforeEvening.cycleEndUtc.toISOString(), ist(2026, 12, 30, 6, 0).toISOString());

    const atEvening = getReportingWindow(ist(2026, 12, 29, 18, 0, 0), IST, 'active_cycle');
    assert.equal(atEvening.isClosurePromptOpen, true);
    assert.equal(atEvening.creationCutoffUtc.toISOString(), ist(2026, 12, 29, 18, 0).toISOString());

    const afterMidnight = getReportingWindow(ist(2026, 12, 30, 2, 15, 0), IST, 'active_cycle');
    assert.equal(afterMidnight.isClosurePromptOpen, true);
    assert.equal(afterMidnight.cycleStartUtc.toISOString(), ist(2026, 12, 29, 6, 0).toISOString());
    assert.equal(afterMidnight.creationCutoffUtc.toISOString(), ist(2026, 12, 29, 18, 0).toISOString());
    assert.equal(afterMidnight.cycleEndUtc.toISOString(), ist(2026, 12, 30, 6, 0).toISOString());

    const morningOpen = getReportingWindow(ist(2026, 12, 30, 6, 0, 0), IST, 'active_cycle');
    assert.equal(morningOpen.isClosurePromptOpen, false);
    assert.equal(morningOpen.cycleStartUtc.toISOString(), ist(2026, 12, 30, 6, 0).toISOString());
    assert.equal(morningOpen.creationCutoffUtc.toISOString(), ist(2026, 12, 30, 18, 0).toISOString());
});

test('completed_sweep window exempts tasks created at or after 18:00 IST yesterday and before 06:30 sweep', () => {
    const sweepRunAt = ist(2026, 12, 30, 6, 30, 0);
    const sweep = getReportingWindow(sweepRunAt, IST, 'completed_sweep');

    assert.equal(sweep.cycleStartUtc.toISOString(), ist(2026, 12, 29, 6, 0).toISOString());
    assert.equal(sweep.creationCutoffUtc.toISOString(), ist(2026, 12, 29, 18, 0).toISOString());
    assert.equal(sweep.cycleEndUtc.toISOString(), ist(2026, 12, 30, 6, 0).toISOString());

    // 17:59:59 IST on Dec 29 -> MUST be included (< cutoff)
    assert.equal(ist(2026, 12, 29, 17, 59, 59) < sweep.creationCutoffUtc, true);
    // 18:00:00 IST on Dec 29 -> EXEMPT (>= cutoff)
    assert.equal(ist(2026, 12, 29, 18, 0, 0) < sweep.creationCutoffUtc, false);
    // 18:05:00 IST on Dec 29 -> EXEMPT
    assert.equal(ist(2026, 12, 29, 18, 5, 0) < sweep.creationCutoffUtc, false);
    // 00:30:00 IST on Dec 30 -> EXEMPT
    assert.equal(ist(2026, 12, 30, 0, 30, 0) < sweep.creationCutoffUtc, false);
    // 06:05:00 IST on Dec 30 (before 6:30 sweep) -> EXEMPT
    assert.equal(ist(2026, 12, 30, 6, 5, 0) < sweep.creationCutoffUtc, false);

    // Next morning sweep (Dec 31 06:30 IST): Dec 29 18:05 task IS now included
    const nextSweep = getReportingWindow(ist(2026, 12, 31, 6, 30, 0), IST, 'completed_sweep');
    assert.equal(ist(2026, 12, 29, 18, 5, 0) < nextSweep.creationCutoffUtc, true);
});

test('getClosureReportDateKey attributes pre-06:00 IST closures to previous day', () => {
    assert.equal(getClosureReportDateKey(ist(2026, 12, 29, 23, 30), IST), '2026-12-29');
    assert.equal(getClosureReportDateKey(ist(2026, 12, 30, 5, 59, 59), IST), '2026-12-29');
    assert.equal(getClosureReportDateKey(ist(2026, 12, 30, 6, 0, 0), IST), '2026-12-30');
    // Month/year rollover check
    assert.equal(getClosureReportDateKey(ist(2027, 1, 1, 3, 0, 0), IST), '2026-12-31');
});

test('calculateLiveHealthScore scales remaining 70 points to 100% when reporting is disabled', () => {
    const ref = new Date('2026-12-29T10:00:00.000Z');
    const tasks = [
        {
            staff_id: 's1',
            status: 'in_progress' as const,
            is_unreported: true,
            due_date: '2026-12-20', // overdue
            status_updated_at: '2026-12-28T00:00:00.000Z',
        },
        {
            staff_id: 's2',
            status: 'in_progress' as const,
            is_unreported: true,
            due_date: '2027-01-15', // not overdue
            status_updated_at: '2026-12-28T00:00:00.000Z',
        },
    ];

    // Deadline = 17.5/35, Dependency = 20/20, Stability = 15/15 => 52.5/70 * 100 = 75
    const disabledScore = calculateLiveHealthScore(tasks, {
        reportingEnabled: false,
        referenceDate: ref,
    });
    assert.equal(disabledScore.reporting_score, 0);
    assert.equal(disabledScore.deadline_score, 17.5);
    assert.equal(disabledScore.total_score, 75);
    assert.match(disabledScore.biggest_impact_factor || '', /overdue/i);

    // Enabled: Reporting = 0/30 + Deadline 17.5 + Dep 20 + Stab 15 = 52.5
    const enabledScore = calculateLiveHealthScore(tasks, {
        reportingEnabled: true,
        referenceDate: ref,
    });
    assert.equal(enabledScore.reporting_score, 0);
    assert.equal(enabledScore.total_score, 52.5);
    assert.match(enabledScore.biggest_impact_factor || '', /unreported/i);
});

test('calculateLiveHealthScore excludes partner-assigned tasks from reporting discipline', () => {
    const ref = new Date('2026-12-29T10:00:00.000Z');
    const partnerIds = new Set(['p1']);
    const tasks = [
        {
            staff_id: 'p1',
            status: 'in_progress' as const,
            is_unreported: true, // should be ignored
            due_date: '2027-01-15',
            status_updated_at: '2026-12-28T00:00:00.000Z',
        },
        {
            staff_id: 's1',
            status: 'in_progress' as const,
            is_unreported: false,
            due_date: '2027-01-15',
            status_updated_at: '2026-12-28T00:00:00.000Z',
        },
    ];

    const mixedScore = calculateLiveHealthScore(tasks, {
        reportingEnabled: true,
        partnerUserIds: partnerIds,
        referenceDate: ref,
    });
    assert.equal(mixedScore.reporting_score, 30);
    assert.equal(mixedScore.total_score, 100);

    // Only partner tasks -> scales remaining 70 to 100%
    const partnerOnlyScore = calculateLiveHealthScore([tasks[0]], {
        reportingEnabled: true,
        partnerUserIds: partnerIds,
        referenceDate: ref,
    });
    assert.equal(partnerOnlyScore.reporting_score, 0);
    assert.equal(partnerOnlyScore.total_score, 100);
});
