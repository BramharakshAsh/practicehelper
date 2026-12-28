import type {
  Client,
  ClientStaffRelation,
  ComplianceType,
  QuarterTriggerMode,
  RecurringAssignmentMode,
  RecurringFrequency,
} from '../types';

export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const SHORT_MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

export const POST_QUARTER_END_MONTHS = [1, 4, 7, 10] as const;
export const QUARTER_END_MONTHS = [3, 6, 9, 12] as const;
export const ADVANCE_TAX_MAX_DAY = 15;
export const DEFAULT_CUSTOM_DUE_DAYS_OFFSET = 15;

export interface ScheduleRuleInput {
  frequency: RecurringFrequency;
  execution_day: number;
  execution_month?: number | null;
  quarter_trigger_mode?: QuarterTriggerMode;
  due_days_offset?: number;
}

export interface PeriodDescriptor {
  type: 'month' | 'quarter' | 'year';
  month?: number; // 1-12 (for monthly)
  quarter?: 1 | 2 | 3 | 4; // Indian FY quarter (for quarterly)
  year: number; // Calendar year for monthly, FY start year for quarterly/yearly
  label: string; // Display text, e.g., "November 2026", "Q3 FY2026-27", "FY 2025-26"
  periodKey: string; // Idempotency key, e.g., "2026-11", "FY2026-27-Q3", "FY2025-26"
}

export interface UpcomingRunPreview {
  runDate: string; // YYYY-MM-DD
  period: PeriodDescriptor;
  dueDate: string; // YYYY-MM-DD
}

export interface StaffPickResult {
  staffId: string;
  method: 'smart' | 'random' | 'fixed';
}

export interface RuleScheduleConstraints {
  isFrequencyLocked: boolean;
  lockedFrequency: RecurringFrequency | null;
  isQuarterModeLocked: boolean;
  lockedQuarterMode: QuarterTriggerMode | null;
  allowedMonths: number[]; // 1-12 (for yearly selection)
  minDay: number;
  maxDay: number; // Strictly capped so generation never falls after statutory due date
  dueDay: number | null; // Valid calendar day (1-31) if configured on compliance_type
  knownDueMonth: number | null; // 1-12 only for yearly codes explicitly defined in code
  needsConfirmationReason: string | null;
}

/**
 * Return the explicitly configured statutory due month (1-12) for yearly compliance codes
 * already defined in CAControl. Returns null for unknown/ambiguous codes so callers
 * do not silently assume a due month.
 */
export function getKnownYearlyDueMonth(
  compliance?: Pick<ComplianceType, 'code' | 'frequency'> | null
): number | null {
  if (!compliance || compliance.frequency !== 'yearly') return null;
  const code = (compliance.code || '').toUpperCase();
  if (code === 'ITR_NONAUDIT') return 7; // July
  if (code === 'TAX_AUDIT' || code === 'TAX-AUDIT' || code === 'AUDIT' || code === 'STAT_AUDIT') {
    return 9; // September
  }
  if (code === '3CEB' || code === 'TP-AUDIT' || code === 'ITR_AUDIT') return 10; // October
  if (code.startsWith('GSTR9')) return 12; // December
  return null;
}

/**
 * Derive UI and validation constraints for a recurring task rule from its linked compliance_type.
 * Standard compliance types lock frequency (and quarterly trigger mode) and cap day/month choices
 * so a recurring task can never be scheduled after its configured due date.
 */
export function getRuleScheduleConstraints(
  compliance: Pick<ComplianceType, 'name' | 'code' | 'frequency' | 'due_day'> | null | undefined,
  selectedFrequency: RecurringFrequency,
  selectedMonth?: number | null,
  selectedQuarterMode: QuarterTriggerMode = 'post_quarter_end'
): RuleScheduleConstraints {
  // Custom task (no linked compliance type)
  if (!compliance) {
    const isAdvTaxMode =
      selectedFrequency === 'quarterly' && selectedQuarterMode === 'quarter_end_month';
    const monthForDays = selectedFrequency === 'yearly' ? selectedMonth || 1 : null;
    const maxDay = isAdvTaxMode
      ? ADVANCE_TAX_MAX_DAY
      : monthForDays
        ? getDaysInMonth(2028, monthForDays) // Allow Feb 29 (clamped to 28 in non-leap years)
        : 31;
    return {
      isFrequencyLocked: false,
      lockedFrequency: null,
      isQuarterModeLocked: false,
      lockedQuarterMode: null,
      allowedMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
      minDay: 1,
      maxDay,
      dueDay: null,
      knownDueMonth: null,
      needsConfirmationReason: null,
    };
  }

  const rawDueDay =
    typeof compliance.due_day === 'number' && compliance.due_day > 0 ? compliance.due_day : null;
  const hasValidCalendarDueDay = rawDueDay !== null && rawDueDay <= 31;
  const validDueDay = hasValidCalendarDueDay ? rawDueDay : null;

  // Compliance types configured as 'as_needed' (no fixed frequency in DB)
  if (compliance.frequency === 'as_needed') {
    const isAdvTaxMode =
      selectedFrequency === 'quarterly' && selectedQuarterMode === 'quarter_end_month';
    const monthForDays = selectedFrequency === 'yearly' ? selectedMonth || 1 : null;
    const calendarMax = monthForDays ? getDaysInMonth(2028, monthForDays) : 31;
    const maxDay = isAdvTaxMode
      ? Math.min(ADVANCE_TAX_MAX_DAY, validDueDay ?? ADVANCE_TAX_MAX_DAY)
      : Math.min(calendarMax, validDueDay ?? calendarMax);

    return {
      isFrequencyLocked: false,
      lockedFrequency: null,
      isQuarterModeLocked: false,
      lockedQuarterMode: null,
      allowedMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
      minDay: 1,
      maxDay,
      dueDay: validDueDay,
      knownDueMonth: null,
      needsConfirmationReason:
        `${compliance.name} has frequency "as_needed" in compliance settings (no fixed schedule). Please confirm the frequency and run date manually.`,
    };
  }

  // Monthly standard compliance (e.g., GSTR-1 Monthly due_day=11 -> days 1..11)
  if (compliance.frequency === 'monthly') {
    return {
      isFrequencyLocked: true,
      lockedFrequency: 'monthly',
      isQuarterModeLocked: true,
      lockedQuarterMode: 'post_quarter_end',
      allowedMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
      minDay: 1,
      maxDay: validDueDay ?? 31,
      dueDay: validDueDay,
      knownDueMonth: null,
      needsConfirmationReason: hasValidCalendarDueDay
        ? null
        : `${compliance.name} does not have a valid due day configured. Please confirm the run day manually.`,
    };
  }

  // Quarterly standard compliance (Advance Tax -> quarter_end_month 1..15; others -> post_quarter_end 1..due_day)
  if (compliance.frequency === 'quarterly') {
    const isAdvTax = isAdvanceTaxCompliance(compliance);
    const lockedQuarterMode: QuarterTriggerMode = isAdvTax
      ? 'quarter_end_month'
      : 'post_quarter_end';
    const maxDay = isAdvTax
      ? Math.min(ADVANCE_TAX_MAX_DAY, validDueDay ?? ADVANCE_TAX_MAX_DAY)
      : validDueDay ?? 31;

    return {
      isFrequencyLocked: true,
      lockedFrequency: 'quarterly',
      isQuarterModeLocked: true,
      lockedQuarterMode,
      allowedMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
      minDay: 1,
      maxDay,
      dueDay: validDueDay,
      knownDueMonth: null,
      needsConfirmationReason: hasValidCalendarDueDay
        ? null
        : `${compliance.name} does not have a valid due day configured. Please confirm the run day manually.`,
    };
  }

  // Yearly standard compliance
  const knownDueMonth = getKnownYearlyDueMonth(compliance);
  const allowedMonths = knownDueMonth
    ? Array.from({ length: knownDueMonth }, (_, i) => i + 1)
    : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

  const effectiveMonth =
    selectedMonth && allowedMonths.includes(selectedMonth)
      ? selectedMonth
      : allowedMonths[allowedMonths.length - 1];
  const calendarDaysInMonth = getDaysInMonth(2028, effectiveMonth);

  let maxDay = calendarDaysInMonth;
  if (knownDueMonth !== null && validDueDay !== null) {
    // Only cap by due_day when generating in the actual due month; earlier months allow any valid day
    maxDay =
      effectiveMonth === knownDueMonth
        ? Math.min(validDueDay, calendarDaysInMonth)
        : calendarDaysInMonth;
  } else if (knownDueMonth === null && validDueDay !== null) {
    maxDay = Math.min(validDueDay, calendarDaysInMonth);
  }

  let needsConfirmationReason: string | null = null;
  if (rawDueDay !== null && rawDueDay > 31) {
    needsConfirmationReason =
      `${compliance.name} has due_day=${rawDueDay} (not a calendar day of month) and no confirmed due month in compliance settings. Please verify your generation month and day.`;
  } else if (knownDueMonth === null) {
    needsConfirmationReason =
      `${compliance.name} does not have a confirmed statutory due month in compliance settings yet. Please verify your generation month and day.`;
  }

  return {
    isFrequencyLocked: true,
    lockedFrequency: 'yearly',
    isQuarterModeLocked: true,
    lockedQuarterMode: 'post_quarter_end',
    allowedMonths,
    minDay: 1,
    maxDay,
    dueDay: validDueDay,
    knownDueMonth,
    needsConfirmationReason,
  };
}

/**
 * Number of calendar days in a 1-based month (1=Jan .. 12=Dec).
 * Uses UTC to stay immune to server or browser DST transitions.
 */
export function getDaysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

/**
 * Clamp a requested day-of-month to the valid range of the given month.
 * Example: day=31 in Feb 2027 -> 28; Feb 2028 -> 29; Apr 2027 -> 30.
 */
export function clampDay(year: number, month1Based: number, day: number): number {
  const maxDay = getDaysInMonth(year, month1Based);
  return Math.max(1, Math.min(Math.trunc(day), maxDay));
}

/**
 * Format a calendar date as YYYY-MM-DD with automatic day-of-month clamping.
 */
export function formatDateISO(year: number, month1Based: number, day: number): string {
  const safeDay = clampDay(year, month1Based, day);
  return `${String(year).padStart(4, '0')}-${String(month1Based).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}

/**
 * Parse a YYYY-MM-DD string (or ISO timestamp prefix) into 1-based numeric parts.
 */
export function parseISODateParts(dateStr: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  if (!match) {
    throw new Error(`Invalid ISO date string: "${dateStr}"`);
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

/**
 * Add calendar days to a YYYY-MM-DD string in pure UTC.
 */
export function addDaysISO(dateStr: string, days: number): string {
  const { year, month, day } = parseISODateParts(dateStr);
  const dt = new Date(Date.UTC(year, month - 1, day + days));
  return formatDateISO(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/**
 * Format a financial year span such as "2026-27" from its start year (2026).
 */
export function formatFYSpan(fyStartYear: number): string {
  return `${fyStartYear}-${String(fyStartYear + 1).slice(2)}`;
}

/**
 * Return true if the compliance type represents Indian Advance Tax.
 */
export function isAdvanceTaxCompliance(
  compliance?: Pick<ComplianceType, 'name' | 'code'> | null
): boolean {
  if (!compliance) return false;
  const code = (compliance.code || '').toUpperCase();
  const name = (compliance.name || '').toLowerCase();
  return name.includes('advance tax') || code === 'ADV_TAX' || code === 'ADVANCE_TAX';
}

/**
 * Return valid trigger months (1-12) for a recurring rule.
 */
export function getTriggerMonths(rule: ScheduleRuleInput): number[] {
  if (rule.frequency === 'monthly') {
    return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  }
  if (rule.frequency === 'quarterly') {
    return rule.quarter_trigger_mode === 'quarter_end_month'
      ? [...QUARTER_END_MONTHS]
      : [...POST_QUARTER_END_MONTHS];
  }
  if (rule.frequency === 'yearly') {
    const month = rule.execution_month;
    if (!month || month < 1 || month > 12) {
      throw new Error('Yearly recurring rule requires execution_month between 1 and 12');
    }
    return [month];
  }
  throw new Error(`Unsupported frequency: ${String(rule.frequency)}`);
}

/**
 * Build a PeriodDescriptor for explicit user-selected period values
 * (used by Manual TaskModal and One-Time AutoTaskModal).
 */
export function buildPeriodDescriptor(input: {
  type: 'month' | 'quarter' | 'year';
  month?: number;
  quarter?: 1 | 2 | 3 | 4;
  year: number;
}): PeriodDescriptor {
  if (input.type === 'month') {
    const month = input.month ?? 1;
    return {
      type: 'month',
      month,
      year: input.year,
      label: `${MONTH_NAMES[month - 1]} ${input.year}`,
      periodKey: `${input.year}-${String(month).padStart(2, '0')}`,
    };
  }
  if (input.type === 'quarter') {
    const quarter = input.quarter ?? 1;
    const span = formatFYSpan(input.year);
    return {
      type: 'quarter',
      quarter,
      year: input.year,
      label: `Q${quarter} FY${span}`,
      periodKey: `FY${span}-Q${quarter}`,
    };
  }
  const span = formatFYSpan(input.year);
  return {
    type: 'year',
    year: input.year,
    label: `FY ${span}`,
    periodKey: `FY${span}`,
  };
}

/**
 * Compute the target compliance period generated when a recurring rule runs on `runDateStr`.
 *
 * Rules:
 * - Monthly: previous calendar month (e.g., Dec 2026 -> November 2026).
 * - Quarterly (post_quarter_end): previous completed Indian FY quarter
 *   (Jan->Q3 prev FY start, Apr->Q4, Jul->Q1, Oct->Q2).
 * - Quarterly (quarter_end_month, e.g., Advance Tax): current Indian FY quarter
 *   (Jun->Q1, Sep->Q2, Dec->Q3, Mar->Q4).
 * - Yearly: last completed Indian FY (Jan-Mar -> year - 2; Apr-Dec -> year - 1).
 */
export function computePeriodForRun(
  runDateStr: string,
  frequency: RecurringFrequency,
  quarterTriggerMode: QuarterTriggerMode = 'post_quarter_end'
): PeriodDescriptor {
  const { year, month } = parseISODateParts(runDateStr);

  if (frequency === 'monthly') {
    const targetMonth = month === 1 ? 12 : month - 1;
    const targetYear = month === 1 ? year - 1 : year;
    return buildPeriodDescriptor({ type: 'month', month: targetMonth, year: targetYear });
  }

  if (frequency === 'quarterly') {
    if (quarterTriggerMode === 'quarter_end_month') {
      if (month >= 4 && month <= 6) return buildPeriodDescriptor({ type: 'quarter', quarter: 1, year });
      if (month >= 7 && month <= 9) return buildPeriodDescriptor({ type: 'quarter', quarter: 2, year });
      if (month >= 10 && month <= 12) return buildPeriodDescriptor({ type: 'quarter', quarter: 3, year });
      return buildPeriodDescriptor({ type: 'quarter', quarter: 4, year: year - 1 });
    }
    // post_quarter_end: most recently completed quarter
    if (month <= 3) return buildPeriodDescriptor({ type: 'quarter', quarter: 3, year: year - 1 });
    if (month <= 6) return buildPeriodDescriptor({ type: 'quarter', quarter: 4, year: year - 1 });
    if (month <= 9) return buildPeriodDescriptor({ type: 'quarter', quarter: 1, year });
    return buildPeriodDescriptor({ type: 'quarter', quarter: 2, year });
  }

  // Yearly: always targets the last completed Indian FY (Apr 1 - Mar 31)
  const fyStartYear = month <= 3 ? year - 2 : year - 1;
  return buildPeriodDescriptor({ type: 'year', year: fyStartYear });
}

/**
 * Compute the statutory due date (YYYY-MM-DD) for a compliance type and period,
 * matching existing CAControl rules with proper day-of-month clamping.
 */
export function computeDueDateForPeriod(
  compliance: Pick<ComplianceType, 'code' | 'name' | 'frequency' | 'due_day'> | null | undefined,
  period: PeriodDescriptor,
  fallbackRunDateStr?: string,
  dueDaysOffset: number = DEFAULT_CUSTOM_DUE_DAYS_OFFSET
): string {
  if (!compliance || compliance.frequency === 'as_needed') {
    if (fallbackRunDateStr) {
      return addDaysISO(fallbackRunDateStr, dueDaysOffset);
    }
    return formatDateISO(period.year, period.month ?? 1, 15);
  }

  const dueDay = compliance.due_day || 20;
  const code = (compliance.code || '').toUpperCase();

  if (period.type === 'month') {
    const month1 = period.month ?? 1;
    const nextMonth = month1 === 12 ? 1 : month1 + 1;
    const nextYear = month1 === 12 ? period.year + 1 : period.year;
    return formatDateISO(nextYear, nextMonth, dueDay);
  }

  if (period.type === 'quarter') {
    const quarter = period.quarter ?? 1;
    const fyStartYear = period.year;

    if (isAdvanceTaxCompliance(compliance)) {
      const advTaxMonths = [6, 9, 12, 3]; // June, Sept, Dec, March (1-based)
      const dueMonth = advTaxMonths[quarter - 1];
      const dueYear = quarter === 4 ? fyStartYear + 1 : fyStartYear;
      return formatDateISO(dueYear, dueMonth, 15);
    }

    // Standard Indian quarterly compliance (e.g., TDS/QRMP): Q1 Jul, Q2 Oct, Q3 Jan(+1), Q4 May(+1)
    const standardDueMonths = [7, 10, 1, 5];
    const dueMonth = standardDueMonths[quarter - 1];
    const dueYear = quarter === 3 || quarter === 4 ? fyStartYear + 1 : fyStartYear;
    return formatDateISO(dueYear, dueMonth, dueDay);
  }

  // Yearly compliance: due in the following assessment year
  const dueYear = period.year + 1;
  let dueMonth = 7; // July default (ITR non-audit)

  if (code === 'TAX_AUDIT' || code === 'TAX-AUDIT' || code === 'AUDIT' || code === 'STAT_AUDIT') {
    dueMonth = 9; // September
  } else if (code === '3CEB' || code === 'TP-AUDIT' || code === 'ITR_AUDIT') {
    dueMonth = 10; // October
  } else if (code.startsWith('GSTR9')) {
    dueMonth = 12; // December
  }

  return formatDateISO(dueYear, dueMonth, dueDay);
}

/**
 * Compute the next valid scheduled run date (YYYY-MM-DD) for a recurring rule.
 * When `inclusive` is true, returns `referenceDateStr` if it matches a trigger date.
 */
export function computeNextRunDate(
  rule: ScheduleRuleInput,
  referenceDateStr: string,
  inclusive: boolean = false
): string {
  const { year: refYear, month: refMonth } = parseISODateParts(referenceDateStr);
  const triggerMonths = getTriggerMonths(rule);
  const maxDayAllowed =
    rule.frequency === 'quarterly' && rule.quarter_trigger_mode === 'quarter_end_month'
      ? ADVANCE_TAX_MAX_DAY
      : 31;
  const requestedDay = Math.max(1, Math.min(Math.trunc(rule.execution_day), maxDayAllowed));

  for (let yearOffset = 0; yearOffset <= 2; yearOffset++) {
    const candidateYear = refYear + yearOffset;
    for (const candidateMonth of triggerMonths) {
      if (yearOffset === 0 && candidateMonth < refMonth) continue;
      const candidateISO = formatDateISO(candidateYear, candidateMonth, requestedDay);
      const isValid = inclusive ? candidateISO >= referenceDateStr : candidateISO > referenceDateStr;
      if (isValid) {
        return candidateISO;
      }
    }
  }

  throw new Error('Could not compute next run date for recurring rule');
}

/**
 * Preview the next `count` scheduled runs with exact target period labels and due dates.
 */
export function previewUpcomingRuns(
  rule: ScheduleRuleInput,
  compliance: Pick<ComplianceType, 'code' | 'name' | 'frequency' | 'due_day'> | null | undefined,
  startDateStr: string,
  count: number = 3
): UpcomingRunPreview[] {
  const previews: UpcomingRunPreview[] = [];
  let cursor = startDateStr;
  let inclusive = true;

  for (let i = 0; i < count; i++) {
    const runDate = computeNextRunDate(rule, cursor, inclusive);
    const period = computePeriodForRun(
      runDate,
      rule.frequency,
      rule.quarter_trigger_mode || 'post_quarter_end'
    );
    const dueDate = computeDueDateForPeriod(compliance, period, runDate, rule.due_days_offset);
    previews.push({ runDate, period, dueDate });
    cursor = runDate;
    inclusive = false;
  }

  return previews;
}

/**
 * Ordinal suffix helper for day-of-month display (1st, 2nd, 3rd, 4th...).
 */
export function formatOrdinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
}

/**
 * Human-readable description of a recurring schedule.
 */
export function describeSchedule(rule: ScheduleRuleInput): string {
  const dayText = formatOrdinal(rule.execution_day);
  if (rule.frequency === 'monthly') {
    return `${dayText} of every month`;
  }
  if (rule.frequency === 'quarterly') {
    if (rule.quarter_trigger_mode === 'quarter_end_month') {
      return `${dayText} of Mar, Jun, Sep, Dec (Advance Tax)`;
    }
    return `${dayText} of Jan, Apr, Jul, Oct`;
  }
  const monthIdx = (rule.execution_month || 1) - 1;
  return `${dayText} ${MONTH_NAMES[monthIdx] || 'January'} every year`;
}

/**
 * Check if a client's work_types include the given category or compliance code.
 * Matches existing AutoTaskModal matching semantics (case & whitespace insensitive).
 */
export function clientHasWorkType(
  client: Pick<Client, 'work_types'>,
  code: string,
  complianceTypes: Pick<ComplianceType, 'code' | 'category'>[]
): boolean {
  const normalize = (value: string) => value.toLowerCase().replace(/\s+/g, '');
  const normalizedCode = normalize(code);

  const isCategory = complianceTypes.some(ct => normalize(ct.category) === normalizedCode);
  if (isCategory) {
    return client.work_types.some(wt => normalize(wt) === normalizedCode);
  }

  const compliance = complianceTypes.find(ct => ct.code.toUpperCase() === code.toUpperCase());
  if (compliance) {
    const normalizedCategory = normalize(compliance.category);
    return client.work_types.some(wt => normalize(wt) === normalizedCategory);
  }

  return client.work_types.some(wt => wt.toUpperCase() === code.toUpperCase());
}

/**
 * Return true if a recurring rule's category matches any of the client's work_types.
 */
export function ruleMatchesClientWorkTypes(
  rule: { compliance_category?: string | null; compliance_type_id?: string | null },
  clientWorkTypes: string[],
  complianceTypes: Pick<ComplianceType, 'id' | 'category'>[]
): boolean {
  const normalize = (value: string) => value.toLowerCase().replace(/\s+/g, '');
  const category =
    rule.compliance_category ||
    complianceTypes.find(ct => ct.id === rule.compliance_type_id)?.category;
  if (!category) return false;
  const normalizedCategory = normalize(category);
  return clientWorkTypes.some(wt => normalize(wt) === normalizedCategory);
}

/**
 * Select assignee for a client using AutoTask's current allocation behavior:
 * 1. Fixed staff override if configured and active.
 * 2. Client-staff default relation if mapped and active.
 * 3. Random pick from active staff pool (matches current AutoTaskModal behavior).
 */
export function pickStaffForClient(
  clientId: string,
  relations: Pick<ClientStaffRelation, 'client_id' | 'staff_id'>[],
  activeStaffIds: string[],
  assignmentMode: RecurringAssignmentMode = 'smart',
  fixedStaffId?: string | null,
  randomFn: () => number = Math.random
): StaffPickResult | null {
  if (activeStaffIds.length === 0) return null;

  if (assignmentMode === 'fixed_staff' && fixedStaffId && activeStaffIds.includes(fixedStaffId)) {
    return { staffId: fixedStaffId, method: 'fixed' };
  }

  const relation = relations.find(r => r.client_id === clientId);
  if (relation && activeStaffIds.includes(relation.staff_id)) {
    return { staffId: relation.staff_id, method: 'smart' };
  }

  const randomIndex = Math.floor(randomFn() * activeStaffIds.length);
  return { staffId: activeStaffIds[randomIndex], method: 'random' };
}
