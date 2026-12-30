import { fromZonedTime } from 'date-fns-tz';

/** Default firm timezone used when `firms.timezone` is not set. */
export const DEFAULT_REPORTING_TIMEZONE = 'Asia/Kolkata';

/** Local hour (24h) when a reporting day begins / previous night's closure ends. */
export const REPORTING_DAY_START_HOUR = 6;

/** Local hour (24h) when the daily closure modal opens and new-task grace cutoff begins. */
export const REPORTING_START_HOUR = 18;

/** Default number of missed reporting days before a non-partner account is locked. */
export const DEFAULT_UNREPORTED_LOCK_THRESHOLD = 3;

export const MIN_LOCK_THRESHOLD = 1;
export const MAX_LOCK_THRESHOLD = 30;

export type ReportingWindowMode = 'active_cycle' | 'completed_sweep';

export interface ReportingWindow {
    /** 06:00 local time at the start of the reporting day (as UTC Date). */
    cycleStartUtc: Date;
    /** 18:00 local time cutoff — tasks created at/after this instant are exempt for this cycle. */
    creationCutoffUtc: Date;
    /** 06:00 local time the following morning when the cycle ends (as UTC Date). */
    cycleEndUtc: Date;
    /** True when local time is in [18:00, 23:59] or [00:00, 05:59]. */
    isClosurePromptOpen: boolean;
}

interface LocalDateParts {
    year: number;
    month: number; // 1-12
    day: number;   // 1-31
    hour: number;  // 0-23
}

function pad2(value: number): string {
    return String(value).padStart(2, '0');
}

function getLocalDateParts(instant: Date, timezone: string): LocalDateParts {
    const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        hour12: false,
    });

    const parts = formatter.formatToParts(instant);
    const getNum = (type: Intl.DateTimeFormatPartTypes): number =>
        Number(parts.find((p) => p.type === type)?.value ?? 0);

    const rawHour = getNum('hour');
    return {
        year: getNum('year'),
        month: getNum('month'),
        day: getNum('day'),
        // Intl may return 24 for midnight in some locales/runtimes
        hour: rawHour === 24 ? 0 : rawHour,
    };
}

function shiftCalendarDate(
    parts: Pick<LocalDateParts, 'year' | 'month' | 'day'>,
    deltaDays: number
): Pick<LocalDateParts, 'year' | 'month' | 'day'> {
    const utcAnchor = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + deltaDays));
    return {
        year: utcAnchor.getUTCFullYear(),
        month: utcAnchor.getUTCMonth() + 1,
        day: utcAnchor.getUTCDate(),
    };
}

function formatDateKey(parts: Pick<LocalDateParts, 'year' | 'month' | 'day'>): string {
    return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

function localWallTimeToUtc(
    parts: Pick<LocalDateParts, 'year' | 'month' | 'day'>,
    hour: number,
    timezone: string
): Date {
    return fromZonedTime(`${formatDateKey(parts)} ${pad2(hour)}:00:00`, timezone);
}

/**
 * Computes the UTC boundaries for a firm's daily reporting cycle.
 *
 * - `active_cycle`: the current cycle for evening modal / reminders.
 *   - 18:00..23:59 on Day D   -> cycle is [D 06:00, D+1 06:00), grace cutoff D 18:00, prompt open.
 *   - 00:00..05:59 on Day D+1 -> cycle is [D 06:00, D+1 06:00), grace cutoff D 18:00, prompt open.
 *   - 06:00..17:59 on Day D   -> cycle is [D 06:00, D+1 06:00), grace cutoff D 18:00, prompt closed.
 * - `completed_sweep`: the just-ended cycle for the morning sweep cron.
 *   - 06:00..23:59 on Day D+1 -> cycle is [D 06:00, D+1 06:00), grace cutoff D 18:00.
 *   - 00:00..05:59 on Day D+1 -> shifts back one more day to [D-1 06:00, D 06:00), grace cutoff D-1 18:00.
 */
export function getReportingWindow(
    now: Date,
    timezone: string | null | undefined,
    mode: ReportingWindowMode
): ReportingWindow {
    const resolvedTimezone = timezone || DEFAULT_REPORTING_TIMEZONE;
    const local = getLocalDateParts(now, resolvedTimezone);

    const isClosurePromptOpen =
        local.hour >= REPORTING_START_HOUR || local.hour < REPORTING_DAY_START_HOUR;

    let anchorOffsetDays = 0;
    if (mode === 'active_cycle') {
        if (local.hour < REPORTING_DAY_START_HOUR) {
            anchorOffsetDays = -1;
        }
    } else {
        // completed_sweep
        anchorOffsetDays = local.hour < REPORTING_DAY_START_HOUR ? -2 : -1;
    }

    const cycleDay = shiftCalendarDate(local, anchorOffsetDays);
    const nextDay = shiftCalendarDate(cycleDay, 1);

    return {
        cycleStartUtc: localWallTimeToUtc(cycleDay, REPORTING_DAY_START_HOUR, resolvedTimezone),
        creationCutoffUtc: localWallTimeToUtc(cycleDay, REPORTING_START_HOUR, resolvedTimezone),
        cycleEndUtc: localWallTimeToUtc(nextDay, REPORTING_DAY_START_HOUR, resolvedTimezone),
        isClosurePromptOpen,
    };
}

/**
 * Returns the YYYY-MM-DD reporting date key for a closure submission in the firm's timezone.
 * Submissions before 06:00 local time belong to the previous calendar day's closure.
 */
export function getClosureReportDateKey(
    createdAt: string | Date,
    timezone?: string | null
): string {
    const resolvedTimezone = timezone || DEFAULT_REPORTING_TIMEZONE;
    const local = getLocalDateParts(new Date(createdAt), resolvedTimezone);
    const targetDay =
        local.hour < REPORTING_DAY_START_HOUR ? shiftCalendarDate(local, -1) : local;
    return formatDateKey(targetDay);
}
