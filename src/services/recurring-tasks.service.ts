import { supabase } from './supabase';
import { useAuthStore } from '../store/auth.store';
import {
  ComplianceType,
  QuarterTriggerMode,
  RecurringAssignmentMode,
  RecurringFrequency,
  RecurringRuleRunDetails,
  RecurringRuleRunLog,
  RecurringTaskRule,
} from '../types';
import {
  computeNextRunDate,
  DEFAULT_CUSTOM_DUE_DAYS_OFFSET,
  getRuleScheduleConstraints,
  ruleMatchesClientWorkTypes,
} from '../utils/compliance-schedule';

export type { RecurringTaskRule };

export interface SaveRecurringRuleInput {
  compliance_type_id?: string | null;
  compliance_category?: string | null;
  assignment_mode: RecurringAssignmentMode;
  staff_id?: string | null;
  title: string;
  description?: string | null;
  priority: 'low' | 'medium' | 'high';
  frequency: RecurringFrequency;
  execution_day: number;
  execution_month?: number | null;
  quarter_trigger_mode: QuarterTriggerMode;
  due_days_offset?: number;
  start_date: string;
  is_active: boolean;
  client_ids: string[];
}

function normalizeRulePayload(
  input: SaveRecurringRuleInput,
  compliance?: Pick<ComplianceType, 'name' | 'code' | 'frequency' | 'due_day'> | null
) {
  const constraints = getRuleScheduleConstraints(
    compliance,
    input.frequency,
    input.execution_month,
    input.quarter_trigger_mode
  );

  const effectiveFrequency: RecurringFrequency =
    constraints.lockedFrequency ?? input.frequency;
  const effectiveQuarterMode: QuarterTriggerMode =
    effectiveFrequency === 'quarterly'
      ? constraints.lockedQuarterMode ?? input.quarter_trigger_mode
      : 'post_quarter_end';

  const isYearly = effectiveFrequency === 'yearly';
  let effectiveMonth: number | null = null;
  if (isYearly) {
    const requestedMonth = input.execution_month ?? constraints.allowedMonths[constraints.allowedMonths.length - 1];
    if (!constraints.allowedMonths.includes(requestedMonth)) {
      throw new Error(
        `Selected month is after the due date for ${compliance?.name || 'this compliance type'}.`
      );
    }
    effectiveMonth = requestedMonth;
  }

  // Re-evaluate max day with the finalized frequency/month/mode
  const finalConstraints = getRuleScheduleConstraints(
    compliance,
    effectiveFrequency,
    effectiveMonth,
    effectiveQuarterMode
  );

  if (input.execution_day < finalConstraints.minDay || input.execution_day > finalConstraints.maxDay) {
    throw new Error(
      `Generation day must be between ${finalConstraints.minDay} and ${finalConstraints.maxDay} for ${compliance?.name || 'this rule'}.`
    );
  }

  const executionDay = Math.trunc(input.execution_day);
  const nextRunDate = computeNextRunDate(
    {
      frequency: effectiveFrequency,
      execution_day: executionDay,
      execution_month: effectiveMonth,
      quarter_trigger_mode: effectiveQuarterMode,
    },
    input.start_date,
    true
  );

  return {
    compliance_type_id: input.compliance_type_id || null,
    compliance_category: input.compliance_category || null,
    assignment_mode: input.assignment_mode,
    staff_id: input.assignment_mode === 'fixed_staff' ? input.staff_id || null : null,
    title: input.title.trim(),
    description: input.description?.trim() || null,
    priority: input.priority,
    frequency: effectiveFrequency,
    execution_day: executionDay,
    execution_month: effectiveMonth,
    quarter_trigger_mode: effectiveQuarterMode,
    due_days_offset: input.due_days_offset ?? DEFAULT_CUSTOM_DUE_DAYS_OFFSET,
    start_date: input.start_date,
    next_run_date: nextRunDate,
    is_active: input.is_active,
  };
}

class RecurringTasksService {
  private async fetchComplianceForRule(
    complianceTypeId?: string | null
  ): Promise<Pick<ComplianceType, 'name' | 'code' | 'frequency' | 'due_day'> | null> {
    if (!complianceTypeId) return null;
    const { data, error } = await supabase
      .from('compliance_types')
      .select('name, code, frequency, due_day')
      .eq('id', complianceTypeId)
      .maybeSingle();
    if (error) throw error;
    return (data as Pick<ComplianceType, 'name' | 'code' | 'frequency' | 'due_day'> | null);
  }
  async getRecurringRules(): Promise<RecurringTaskRule[]> {
    const firmId = useAuthStore.getState().user?.firm_id;
    if (!firmId) return [];

    const [{ data: rules, error: rulesError }, { data: mappings, error: mapError }] =
      await Promise.all([
        supabase
          .from('recurring_task_rules')
          .select(`
            *,
            compliance_type:compliance_types(id, name, code, category, frequency, due_day),
            staff:users!recurring_task_rules_staff_id_fkey(id, full_name, email)
          `)
          .eq('firm_id', firmId)
          .order('created_at', { ascending: false }),
        supabase
          .from('recurring_rule_clients')
          .select('rule_id, client_id')
          .eq('firm_id', firmId),
      ]);

    if (rulesError) throw rulesError;
    if (mapError) throw mapError;

    const clientMap = new Map<string, string[]>();
    for (const row of (mappings || []) as { rule_id: string; client_id: string }[]) {
      const existing = clientMap.get(row.rule_id) || [];
      existing.push(row.client_id);
      clientMap.set(row.rule_id, existing);
    }

    return ((rules || []) as RecurringTaskRule[]).map(rule => ({
      ...rule,
      client_ids: clientMap.get(rule.id) || (rule.client_id ? [rule.client_id] : []),
    }));
  }

  async createRecurringRule(input: SaveRecurringRuleInput): Promise<RecurringTaskRule> {
    const user = useAuthStore.getState().user;
    if (!user?.firm_id) throw new Error('User not authenticated');

    const compliance = await this.fetchComplianceForRule(input.compliance_type_id);
    const payload = normalizeRulePayload(input, compliance);
    const { data, error } = await supabase
      .from('recurring_task_rules')
      .insert({
        ...payload,
        firm_id: user.firm_id,
        created_by: user.id,
      })
      .select()
      .single();

    if (error) throw error;

    await this.syncRuleClients(data.id, user.firm_id, input.client_ids);
    return { ...(data as RecurringTaskRule), client_ids: input.client_ids };
  }

  async updateRecurringRule(
    id: string,
    input: SaveRecurringRuleInput
  ): Promise<RecurringTaskRule> {
    const firmId = useAuthStore.getState().user?.firm_id;
    if (!firmId) throw new Error('User not authenticated');

    const compliance = await this.fetchComplianceForRule(input.compliance_type_id);
    const payload = normalizeRulePayload(input, compliance);
    const { data, error } = await supabase
      .from('recurring_task_rules')
      .update({ ...payload, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('firm_id', firmId)
      .select()
      .single();

    if (error) throw error;

    await this.syncRuleClients(id, firmId, input.client_ids);
    return { ...(data as RecurringTaskRule), client_ids: input.client_ids };
  }

  private async syncRuleClients(
    ruleId: string,
    firmId: string,
    clientIds: string[]
  ): Promise<void> {
    const { error: deleteError } = await supabase
      .from('recurring_rule_clients')
      .delete()
      .eq('rule_id', ruleId)
      .eq('firm_id', firmId);

    if (deleteError) throw deleteError;

    const uniqueIds = Array.from(new Set(clientIds.filter(Boolean)));
    if (uniqueIds.length === 0) return;

    const { error: insertError } = await supabase
      .from('recurring_rule_clients')
      .insert(uniqueIds.map(clientId => ({ rule_id: ruleId, client_id: clientId, firm_id: firmId })));

    if (insertError) throw insertError;
  }

  async toggleRuleStatus(id: string, isActive: boolean): Promise<void> {
    const firmId = useAuthStore.getState().user?.firm_id;
    if (!firmId) throw new Error('User not authenticated');

    const { error } = await supabase
      .from('recurring_task_rules')
      .update({ is_active: isActive, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('firm_id', firmId);

    if (error) throw error;
  }

  async deleteRecurringRule(id: string): Promise<void> {
    const firmId = useAuthStore.getState().user?.firm_id;
    if (!firmId) throw new Error('User not authenticated');

    const { error } = await supabase
      .from('recurring_task_rules')
      .delete()
      .eq('id', id)
      .eq('firm_id', firmId);

    if (error) throw error;
  }

  /**
   * Fetch active recurring rules whose category matches any of the given client work types.
   * Used on client creation to prompt the user to enroll the new client.
   */
  async getMatchingRulesForWorkTypes(
    workTypes: string[],
    complianceTypes: ComplianceType[]
  ): Promise<RecurringTaskRule[]> {
    if (!workTypes || workTypes.length === 0) return [];
    const rules = await this.getRecurringRules();
    return rules.filter(
      rule => rule.is_active && ruleMatchesClientWorkTypes(rule, workTypes, complianceTypes)
    );
  }

  /**
   * Enroll a client into one or more recurring task rules (idempotent).
   */
  async enrollClientInRules(clientId: string, ruleIds: string[]): Promise<void> {
    const firmId = useAuthStore.getState().user?.firm_id;
    if (!firmId) throw new Error('User not authenticated');

    const uniqueRuleIds = Array.from(new Set(ruleIds.filter(Boolean)));
    if (uniqueRuleIds.length === 0) return;

    const { error } = await supabase.from('recurring_rule_clients').upsert(
      uniqueRuleIds.map(ruleId => ({
        rule_id: ruleId,
        client_id: clientId,
        firm_id: firmId,
      })),
      { onConflict: 'rule_id,client_id', ignoreDuplicates: true }
    );

    if (error) throw error;
  }

  /**
   * Trigger a single rule immediately (or dry-run preview) via the authenticated API route.
   */
  async runRuleNow(ruleId: string, dryRun: boolean = false): Promise<RecurringRuleRunDetails> {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData.session?.access_token;
    if (!token) throw new Error('Session expired. Please sign in again.');

    const response = await fetch('/api/recurring-tasks/run', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ ruleId, dryRun }),
    });

    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload?.error || 'Failed to run recurring task rule');
    }

    return payload.result as RecurringRuleRunDetails;
  }

  async getRunLogs(ruleId?: string, limit: number = 20): Promise<RecurringRuleRunLog[]> {
    const firmId = useAuthStore.getState().user?.firm_id;
    if (!firmId) return [];

    let query = supabase
      .from('automation_logs')
      .select('*')
      .eq('firm_id', firmId)
      .eq('type', 'recurring_task_generation')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (ruleId) {
      query = query.contains('details', { rule_id: ruleId });
    }

    const { data, error } = await query;
    if (error) throw error;
    return (data || []) as RecurringRuleRunLog[];
  }
}

export const recurringTasksService = new RecurringTasksService();
