import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clampDay,
  computeDueDateForPeriod,
  computeNextRunDate,
  computePeriodForRun,
  formatDateISO,
  getRuleScheduleConstraints,
  pickStaffForClient,
  previewUpcomingRuns,
  ruleMatchesClientWorkTypes,
} from './compliance-schedule.ts';

test('day clamping handles February, leap years, and 30-day months', () => {
  assert.equal(clampDay(2027, 2, 31), 28);
  assert.equal(clampDay(2028, 2, 31), 29);
  assert.equal(clampDay(2027, 4, 31), 30);
  assert.equal(formatDateISO(2027, 2, 31), '2027-02-28');
  assert.equal(formatDateISO(2028, 2, 30), '2028-02-29');
});

test('monthly tasks target the previous calendar month including year rollover', () => {
  const novForDec = computePeriodForRun('2026-12-05', 'monthly');
  assert.equal(novForDec.label, 'November 2026');
  assert.equal(novForDec.periodKey, '2026-11');

  const decForJan = computePeriodForRun('2027-01-05', 'monthly');
  assert.equal(decForJan.label, 'December 2026');
  assert.equal(decForJan.periodKey, '2026-12');
});

test('quarterly post_quarter_end tasks target previous Indian FY quarter', () => {
  const janRun = computePeriodForRun('2027-01-10', 'quarterly', 'post_quarter_end');
  assert.equal(janRun.label, 'Q3 FY2026-27');
  assert.equal(janRun.periodKey, 'FY2026-27-Q3');

  const aprRun = computePeriodForRun('2027-04-10', 'quarterly', 'post_quarter_end');
  assert.equal(aprRun.label, 'Q4 FY2026-27');
  assert.equal(aprRun.periodKey, 'FY2026-27-Q4');

  const julRun = computePeriodForRun('2027-07-10', 'quarterly', 'post_quarter_end');
  assert.equal(julRun.label, 'Q1 FY2027-28');
  assert.equal(julRun.periodKey, 'FY2027-28-Q1');

  const octRun = computePeriodForRun('2027-10-10', 'quarterly', 'post_quarter_end');
  assert.equal(octRun.label, 'Q2 FY2027-28');
  assert.equal(octRun.periodKey, 'FY2027-28-Q2');
});

test('quarterly Advance Tax tasks trigger in last month of quarter (1-15) for current quarter', () => {
  const junRun = computePeriodForRun('2027-06-05', 'quarterly', 'quarter_end_month');
  assert.equal(junRun.label, 'Q1 FY2027-28');

  const sepRun = computePeriodForRun('2027-09-10', 'quarterly', 'quarter_end_month');
  assert.equal(sepRun.label, 'Q2 FY2027-28');

  const decRun = computePeriodForRun('2026-12-01', 'quarterly', 'quarter_end_month');
  assert.equal(decRun.label, 'Q3 FY2026-27');

  const marRun = computePeriodForRun('2027-03-15', 'quarterly', 'quarter_end_month');
  assert.equal(marRun.label, 'Q4 FY2026-27');

  const advTax = { code: 'ADV_TAX', name: 'Advance Tax', frequency: 'quarterly' as const, due_day: 15 };
  assert.equal(computeDueDateForPeriod(advTax, decRun), '2026-12-15');
  assert.equal(computeDueDateForPeriod(advTax, marRun), '2027-03-15');
});

test('yearly tasks always target the last completed FY including Jan-Mar triggers', () => {
  assert.equal(computePeriodForRun('2027-02-15', 'yearly').label, 'FY 2025-26');
  assert.equal(computePeriodForRun('2027-03-31', 'yearly').label, 'FY 2025-26');
  assert.equal(computePeriodForRun('2027-04-01', 'yearly').label, 'FY 2026-27');
  assert.equal(computePeriodForRun('2027-05-01', 'yearly').label, 'FY 2026-27');
  assert.equal(computePeriodForRun('2026-12-28', 'yearly').label, 'FY 2025-26');
});

test('due date computation clamps day 31 in short months and respects special compliance dates', () => {
  const tds = { code: 'TDS-24Q', name: 'TDS Return', frequency: 'quarterly' as const, due_day: 31 };
  const q3 = computePeriodForRun('2027-01-10', 'quarterly', 'post_quarter_end');
  const q4 = computePeriodForRun('2027-04-10', 'quarterly', 'post_quarter_end');
  assert.equal(computeDueDateForPeriod(tds, q3), '2027-01-31');
  assert.equal(computeDueDateForPeriod(tds, q4), '2027-05-31');

  const monthly31 = { code: 'GSTR-3B', name: 'GSTR-3B', frequency: 'monthly' as const, due_day: 31 };
  const janPeriod = computePeriodForRun('2027-02-01', 'monthly');
  assert.equal(computeDueDateForPeriod(monthly31, janPeriod), '2027-02-28');

  const taxAudit = { code: 'TAX_AUDIT', name: 'Tax Audit', frequency: 'yearly' as const, due_day: 30 };
  const fy26 = computePeriodForRun('2027-05-01', 'yearly');
  assert.equal(computeDueDateForPeriod(taxAudit, fy26), '2027-09-30');

  const gstr9 = { code: 'GSTR9', name: 'GSTR-9', frequency: 'yearly' as const, due_day: 31 };
  assert.equal(computeDueDateForPeriod(gstr9, fy26), '2027-12-31');
});

test('computeNextRunDate advances correctly with clamping and inclusive toggle', () => {
  const monthly31 = { frequency: 'monthly' as const, execution_day: 31 };
  assert.equal(computeNextRunDate(monthly31, '2027-01-31', true), '2027-01-31');
  assert.equal(computeNextRunDate(monthly31, '2027-01-31', false), '2027-02-28');
  assert.equal(computeNextRunDate(monthly31, '2028-01-31', false), '2028-02-29');

  const advTax = {
    frequency: 'quarterly' as const,
    execution_day: 25, // Must clamp to 15
    quarter_trigger_mode: 'quarter_end_month' as const,
  };
  assert.equal(computeNextRunDate(advTax, '2026-12-20', false), '2027-03-15');

  const yearlyFeb29 = { frequency: 'yearly' as const, execution_month: 2, execution_day: 29 };
  assert.equal(computeNextRunDate(yearlyFeb29, '2027-01-01', true), '2027-02-28');
  assert.equal(computeNextRunDate(yearlyFeb29, '2027-02-28', false), '2028-02-29');
});

test('previewUpcomingRuns generates 3 sequential runs for quarterly rules', () => {
  const runs = previewUpcomingRuns(
    { frequency: 'quarterly', execution_day: 10, quarter_trigger_mode: 'post_quarter_end' },
    { code: 'TDS-26Q', name: 'TDS 26Q', frequency: 'quarterly', due_day: 31 },
    '2026-12-28',
    3
  );
  assert.deepEqual(runs.map(r => r.runDate), ['2027-01-10', '2027-04-10', '2027-07-10']);
  assert.deepEqual(runs.map(r => r.period.label), ['Q3 FY2026-27', 'Q4 FY2026-27', 'Q1 FY2027-28']);
  assert.deepEqual(runs.map(r => r.dueDate), ['2027-01-31', '2027-05-31', '2027-07-31']);
});

test('pickStaffForClient prefers relation, supports fixed override, falls back randomly', () => {
  const relations = [{ client_id: 'c1', staff_id: 's1' }];
  assert.deepEqual(pickStaffForClient('c1', relations, ['s1', 's2'], 'smart'), {
    staffId: 's1',
    method: 'smart',
  });
  assert.deepEqual(pickStaffForClient('c1', relations, ['s2'], 'smart', null, () => 0), {
    staffId: 's2',
    method: 'random',
  });
  assert.deepEqual(pickStaffForClient('c2', relations, ['s1', 's2'], 'fixed_staff', 's2'), {
    staffId: 's2',
    method: 'fixed',
  });
  assert.equal(pickStaffForClient('c1', relations, [], 'smart'), null);
});

test('ruleMatchesClientWorkTypes matches category case-insensitively', () => {
  const cts = [{ id: 'ct1', category: 'Income Tax' }];
  assert.equal(
    ruleMatchesClientWorkTypes({ compliance_category: 'GST' }, ['gst', 'Audit'], cts),
    true
  );
  assert.equal(
    ruleMatchesClientWorkTypes({ compliance_type_id: 'ct1' }, ['incometax'], cts),
    true
  );
  assert.equal(
    ruleMatchesClientWorkTypes({ compliance_category: 'ROC' }, ['GST'], cts),
    false
  );
});

test('getRuleScheduleConstraints locks frequency and caps days at due_day for standard types', () => {
  // GSTR-1 Monthly -> locked monthly, days 1..11
  const gstr1m = getRuleScheduleConstraints(
    { name: 'GSTR-1 (Monthly)', code: 'GSTR1_M', frequency: 'monthly', due_day: 11 },
    'yearly'
  );
  assert.equal(gstr1m.isFrequencyLocked, true);
  assert.equal(gstr1m.lockedFrequency, 'monthly');
  assert.equal(gstr1m.maxDay, 11);
  assert.equal(gstr1m.needsConfirmationReason, null);

  // TDS Payment -> locked monthly, days 1..7
  const tdsPay = getRuleScheduleConstraints(
    { name: 'TDS Payment', code: 'TDS_PAY', frequency: 'monthly', due_day: 7 },
    'monthly'
  );
  assert.equal(tdsPay.maxDay, 7);

  // Advance Tax (IT_ADV) -> locked quarterly quarter_end_month, days 1..15
  const advTax = getRuleScheduleConstraints(
    { name: 'Advance Tax', code: 'IT_ADV', frequency: 'quarterly', due_day: 15 },
    'monthly'
  );
  assert.equal(advTax.isFrequencyLocked, true);
  assert.equal(advTax.lockedFrequency, 'quarterly');
  assert.equal(advTax.isQuarterModeLocked, true);
  assert.equal(advTax.lockedQuarterMode, 'quarter_end_month');
  assert.equal(advTax.maxDay, 15);

  // GSTR-1 Quarterly -> locked quarterly post_quarter_end, days 1..13
  const gstr1q = getRuleScheduleConstraints(
    { name: 'GSTR-1 (Quarterly)', code: 'GSTR1_Q', frequency: 'quarterly', due_day: 13 },
    'monthly'
  );
  assert.equal(gstr1q.lockedQuarterMode, 'post_quarter_end');
  assert.equal(gstr1q.maxDay, 13);

  // Tax Audit Report -> locked yearly, months Jan..Sep, maxDay 30 in Sep and 31 in Aug
  const taxAuditSep = getRuleScheduleConstraints(
    { name: 'Tax Audit Report', code: 'TAX_AUDIT', frequency: 'yearly', due_day: 30 },
    'yearly',
    9
  );
  assert.equal(taxAuditSep.isFrequencyLocked, true);
  assert.deepEqual(taxAuditSep.allowedMonths, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(taxAuditSep.maxDay, 30);

  const taxAuditAug = getRuleScheduleConstraints(
    { name: 'Tax Audit Report', code: 'TAX_AUDIT', frequency: 'yearly', due_day: 30 },
    'yearly',
    8
  );
  assert.equal(taxAuditAug.maxDay, 31);

  // Form MGT-7 (due_day=60, unknown due month) -> does NOT assume, surfaces confirmation warning
  const mgt7 = getRuleScheduleConstraints(
    { name: 'Form MGT-7', code: 'MGT7', frequency: 'yearly', due_day: 60 },
    'yearly',
    11
  );
  assert.equal(mgt7.isFrequencyLocked, true);
  assert.equal(mgt7.knownDueMonth, null);
  assert.equal(mgt7.maxDay, 30);
  assert.ok(mgt7.needsConfirmationReason);

  // Form MSME-1 (as_needed) -> frequency NOT locked, surfaces confirmation warning
  const msme1 = getRuleScheduleConstraints(
    { name: 'Form MSME-1', code: 'MSME1', frequency: 'as_needed', due_day: 30 },
    'monthly'
  );
  assert.equal(msme1.isFrequencyLocked, false);
  assert.equal(msme1.maxDay, 30);
  assert.ok(msme1.needsConfirmationReason);

  // Custom task -> fully unlocked
  const custom = getRuleScheduleConstraints(null, 'monthly');
  assert.equal(custom.isFrequencyLocked, false);
  assert.equal(custom.maxDay, 31);
  assert.equal(custom.needsConfirmationReason, null);
});
