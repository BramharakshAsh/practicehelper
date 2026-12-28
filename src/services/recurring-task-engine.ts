import { format, toZonedTime } from 'date-fns-tz';
import { supabaseAdmin } from '../lib/cron-supabase';
import {
  computeDueDateForPeriod,
  computeNextRunDate,
  computePeriodForRun,
  pickStaffForClient,
} from '../utils/compliance-schedule';
import type {
  ComplianceType,
  QuarterTriggerMode,
  RecurringAssignmentMode,
  RecurringFrequency,
  RecurringRuleRunDetails,
} from '../types';

const INSERT_BATCH_SIZE = 100;
const DEFAULT_TIMEZONE = 'Asia/Kolkata';

interface RuleRow {
  id: string;
  firm_id: string;
  compliance_type_id: string | null;
  compliance_category: string | null;
  client_id: string | null;
  staff_id: string | null;
  assignment_mode: RecurringAssignmentMode;
  title: string;
  description: string | null;
  priority: 'low' | 'medium' | 'high';
  frequency: RecurringFrequency;
  execution_day: number;
  execution_month: number | null;
  quarter_trigger_mode: QuarterTriggerMode;
  due_days_offset: number;
  start_date: string;
  next_run_date: string;
  is_active: boolean;
  created_by: string | null;
}

interface FirmRow {
  id: string;
  name: string;
  is_active: boolean;
  timezone?: string | null;
}

export interface EngineRunOptions {
  dryRun?: boolean;
  trigger: 'cron' | 'manual';
  /** If provided, execute only this rule (ignores next_run_date <= today check for manual runs). */
  ruleId?: string;
  /** Optional firm restriction for manual partner/manager triggers. */
  firmId?: string;
  /** Optional override date (YYYY-MM-DD) mainly for testing/dry-runs. */
  referenceDateOverride?: string;
}

export interface EngineRunSummary {
  dryRun: boolean;
  rulesEvaluated: number;
  rulesExecuted: number;
  totalTasksCreated: number;
  totalTasksSkipped: number;
  results: RecurringRuleRunDetails[];
}

function getFirmTodayISO(timezone: string, now: Date): string {
  const zoned = toZonedTime(now, timezone);
  return format(zoned, 'yyyy-MM-dd', { timeZone: timezone });
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

async function resolveTargetClientIds(rule: RuleRow): Promise<string[]> {
  const { data: mappings, error } = await supabaseAdmin
    .from('recurring_rule_clients')
    .select('client_id')
    .eq('rule_id', rule.id)
    .eq('firm_id', rule.firm_id);

  if (error) throw error;

  const ids = new Set<string>((mappings || []).map((m: { client_id: string }) => m.client_id));
  if (rule.client_id) {
    ids.add(rule.client_id);
  }
  return Array.from(ids);
}

async function logRuleRun(
  firmId: string,
  status: 'success' | 'partial' | 'failed',
  details: RecurringRuleRunDetails
): Promise<void> {
  const { error } = await supabaseAdmin.from('automation_logs').insert({
    firm_id: firmId,
    type: 'recurring_task_generation',
    status,
    details,
  });
  if (error) {
    console.error('[RECURRING_ENGINE] Failed to write automation_logs:', error.message);
  }
}

async function executeSingleRule(
  rule: RuleRow,
  runDate: string,
  trigger: 'cron' | 'manual',
  dryRun: boolean
): Promise<RecurringRuleRunDetails> {
  const period = computePeriodForRun(
    runDate,
    rule.frequency,
    rule.quarter_trigger_mode || 'post_quarter_end'
  );

  const details: RecurringRuleRunDetails = {
    rule_id: rule.id,
    rule_title: rule.title,
    trigger,
    run_date: runDate,
    period_key: period.periodKey,
    period_label: period.label,
    clients_targeted: 0,
    tasks_created: 0,
    tasks_skipped_duplicate: 0,
    smart_assigned: 0,
    random_assigned: 0,
    fixed_assigned: 0,
    skipped_inactive_clients: 0,
    errors: [],
  };

  // 1. Load linked compliance type (if any)
  let compliance: ComplianceType | null = null;
  if (rule.compliance_type_id) {
    const { data, error } = await supabaseAdmin
      .from('compliance_types')
      .select('id, code, name, category, frequency, due_day')
      .eq('id', rule.compliance_type_id)
      .maybeSingle();
    if (error) throw error;
    compliance = data as ComplianceType | null;
  }

  // 2. Load enrolled client IDs and verify active status within the same firm
  const enrolledClientIds = await resolveTargetClientIds(rule);
  if (enrolledClientIds.length === 0) {
    details.errors?.push('No clients enrolled in this recurring rule.');
    return details;
  }

  const { data: activeClients, error: clientsError } = await supabaseAdmin
    .from('clients')
    .select('id, name, is_active')
    .eq('firm_id', rule.firm_id)
    .in('id', enrolledClientIds)
    .eq('is_active', true);

  if (clientsError) throw clientsError;

  const clientsList = (activeClients || []) as { id: string; name: string; is_active: boolean }[];
  details.clients_targeted = enrolledClientIds.length;
  details.skipped_inactive_clients = enrolledClientIds.length - clientsList.length;

  if (clientsList.length === 0) {
    details.errors?.push('All enrolled clients are inactive.');
    return details;
  }

  // 3. Load active staff & client-staff relations for allocation (matches AutoTask)
  const [{ data: activeStaff, error: staffError }, { data: relations, error: relError }] =
    await Promise.all([
      supabaseAdmin
        .from('staff')
        .select('user_id, is_active')
        .eq('firm_id', rule.firm_id)
        .eq('is_active', true),
      supabaseAdmin
        .from('client_staff_relations')
        .select('client_id, staff_id')
        .eq('firm_id', rule.firm_id),
    ]);

  if (staffError) throw staffError;
  if (relError) throw relError;

  const activeStaffIds = (activeStaff || []).map((s: { user_id: string }) => s.user_id).filter(Boolean);
  if (activeStaffIds.length === 0) {
    details.errors?.push('No active staff members found in firm to assign tasks.');
    return details;
  }

  if (rule.assignment_mode === 'fixed_staff' && (!rule.staff_id || !activeStaffIds.includes(rule.staff_id))) {
    details.errors?.push('Assigned fixed staff member is inactive or missing; fell back to smart allocation.');
  }

  // 4. Pre-check existing tasks for this rule + period (handles partial unique index accurately)
  const { data: existingTasks, error: existingError } = await supabaseAdmin
    .from('tasks')
    .select('client_id, compliance_type_id')
    .eq('recurring_rule_id', rule.id)
    .eq('recurring_period_key', period.periodKey);

  if (existingError) throw existingError;

  const existingKeys = new Set(
    (existingTasks || []).map(
      (t: { client_id: string; compliance_type_id: string | null }) =>
        `${t.client_id}::${t.compliance_type_id ?? 'CUSTOM'}`
    )
  );

  // 5. Build task payloads
  const dueDate = computeDueDateForPeriod(
    compliance,
    period,
    runDate,
    rule.due_days_offset ?? 15
  );
  const baseTitle = compliance?.name || rule.title;
  const taskTitle = `${baseTitle} - ${period.label}`;
  const assignedBy = rule.created_by || (rule.staff_id && activeStaffIds.includes(rule.staff_id) ? rule.staff_id : activeStaffIds[0]);

  const tasksToInsert: Record<string, unknown>[] = [];
  for (const client of clientsList) {
    const key = `${client.id}::${rule.compliance_type_id ?? 'CUSTOM'}`;
    if (existingKeys.has(key)) {
      details.tasks_skipped_duplicate++;
      continue;
    }

    const pick = pickStaffForClient(
      client.id,
      (relations || []) as { client_id: string; staff_id: string }[],
      activeStaffIds,
      rule.assignment_mode || 'smart',
      rule.staff_id
    );

    if (!pick) {
      details.errors?.push(`Could not assign staff for client ${client.name}`);
      continue;
    }

    if (pick.method === 'smart') details.smart_assigned++;
    else if (pick.method === 'random') details.random_assigned++;
    else details.fixed_assigned++;

    tasksToInsert.push({
      firm_id: rule.firm_id,
      client_id: client.id,
      staff_id: pick.staffId,
      compliance_type_id: rule.compliance_type_id || null,
      title: taskTitle,
      description: rule.description || `${baseTitle} for ${client.name}`,
      due_date: dueDate,
      status: 'assigned',
      priority: rule.priority || 'medium',
      period: period.label,
      assigned_by: assignedBy,
      recurring_rule_id: rule.id,
      recurring_period_key: period.periodKey,
    });
  }

  if (dryRun) {
    details.tasks_created = tasksToInsert.length;
    return details;
  }

  // 6. Insert in chunks with race-safe unique-violation fallback
  for (const batch of chunkArray(tasksToInsert, INSERT_BATCH_SIZE)) {
    const { error: insertError } = await supabaseAdmin.from('tasks').insert(batch);
    if (!insertError) {
      details.tasks_created += batch.length;
      continue;
    }

    // Postgres unique violation (concurrent run raced our pre-check) -> retry row by row
    if (insertError.code === '23505') {
      for (const row of batch) {
        const { error: rowError } = await supabaseAdmin.from('tasks').insert(row);
        if (!rowError) {
          details.tasks_created++;
        } else if (rowError.code === '23505') {
          details.tasks_skipped_duplicate++;
        } else {
          details.errors?.push(`Insert failed for client ${String(row.client_id)}: ${rowError.message}`);
        }
      }
    } else {
      details.errors?.push(`Batch insert failed: ${insertError.message}`);
    }
  }

  // 7. Advance rule schedule ONLY on cron runs (or when manual run matched the current scheduled run)
  // Do not advance if a fatal insert error prevented tasks from being created.
  const hasFatalFailure =
    tasksToInsert.length > 0 && details.tasks_created === 0 && details.tasks_skipped_duplicate === 0;

  if (!hasFatalFailure) {
    const updatePayload: Record<string, unknown> = {
      last_generated_at: new Date().toISOString(),
      last_period_key: period.periodKey,
      updated_at: new Date().toISOString(),
    };

    if (trigger === 'cron' || rule.next_run_date <= runDate) {
      const nextRunDate = computeNextRunDate(rule, runDate, false);
      updatePayload.next_run_date = nextRunDate;
    }

    const { error: updateError } = await supabaseAdmin
      .from('recurring_task_rules')
      .update(updatePayload)
      .eq('id', rule.id);

    if (updateError) {
      details.errors?.push(`Failed to update next_run_date: ${updateError.message}`);
    }
  }

  // 8. Persist provenance audit log
  const status: 'success' | 'partial' | 'failed' = hasFatalFailure
    ? 'failed'
    : details.errors && details.errors.length > 0
      ? 'partial'
      : 'success';

  await logRuleRun(rule.firm_id, status, details);

  return details;
}

/**
 * Evaluate and execute due recurring task rules (or a single specified rule).
 */
export async function runRecurringTaskEngine(options: EngineRunOptions): Promise<EngineRunSummary> {
  const now = new Date();
  const dryRun = Boolean(options.dryRun);

  let rulesQuery = supabaseAdmin.from('recurring_task_rules').select('*');

  if (options.ruleId) {
    rulesQuery = rulesQuery.eq('id', options.ruleId);
    if (options.firmId) {
      rulesQuery = rulesQuery.eq('firm_id', options.firmId);
    }
  } else {
    rulesQuery = rulesQuery.eq('is_active', true);
    if (options.firmId) {
      rulesQuery = rulesQuery.eq('firm_id', options.firmId);
    }
  }

  const { data: rawRules, error: rulesError } = await rulesQuery;
  if (rulesError) throw rulesError;

  const rules = (rawRules || []) as RuleRow[];
  const firmIds = Array.from(new Set(rules.map(r => r.firm_id)));

  const firmMap = new Map<string, FirmRow>();
  if (firmIds.length > 0) {
    const { data: firms, error: firmsError } = await supabaseAdmin
      .from('firms')
      .select('id, name, is_active, timezone')
      .in('id', firmIds);
    if (firmsError) throw firmsError;
    for (const f of (firms || []) as FirmRow[]) {
      firmMap.set(f.id, f);
    }
  }

  const summary: EngineRunSummary = {
    dryRun,
    rulesEvaluated: rules.length,
    rulesExecuted: 0,
    totalTasksCreated: 0,
    totalTasksSkipped: 0,
    results: [],
  };

  for (const rule of rules) {
    const firm = firmMap.get(rule.firm_id);
    if (!firm || !firm.is_active) {
      continue;
    }

    const firmTimezone = firm.timezone || DEFAULT_TIMEZONE;
    const firmToday = options.referenceDateOverride || getFirmTodayISO(firmTimezone, now);

    // For cron runs, respect start_date & next_run_date (enables automatic catch-up for missed runs)
    if (options.trigger === 'cron') {
      if (rule.start_date && firmToday < rule.start_date) continue;
      if (rule.next_run_date > firmToday) continue;
    }

    try {
      const result = await executeSingleRule(rule, firmToday, options.trigger, dryRun);
      summary.rulesExecuted++;
      summary.totalTasksCreated += result.tasks_created;
      summary.totalTasksSkipped += result.tasks_skipped_duplicate;
      summary.results.push(result);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unexpected rule execution error';
      console.error(`[RECURRING_ENGINE] Error executing rule ${rule.id}:`, message);
      const failureDetails: RecurringRuleRunDetails = {
        rule_id: rule.id,
        rule_title: rule.title,
        trigger: options.trigger,
        run_date: firmToday,
        period_key: 'unknown',
        period_label: 'unknown',
        clients_targeted: 0,
        tasks_created: 0,
        tasks_skipped_duplicate: 0,
        smart_assigned: 0,
        random_assigned: 0,
        fixed_assigned: 0,
        skipped_inactive_clients: 0,
        errors: [message],
      };
      if (!dryRun) {
        await logRuleRun(rule.firm_id, 'failed', failureDetails);
      }
      summary.results.push(failureDetails);
    }
  }

  return summary;
}
