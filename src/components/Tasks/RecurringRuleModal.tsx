import React, { useMemo, useState } from 'react';
import { X, Calendar, Repeat, Building, Users, Sparkles, AlertCircle } from 'lucide-react';
import {
  Client,
  ComplianceType,
  QuarterTriggerMode,
  RecurringAssignmentMode,
  RecurringFrequency,
  RecurringTaskRule,
  Staff,
} from '../../types';
import { SaveRecurringRuleInput } from '../../services/recurring-tasks.service';
import {
  ADVANCE_TAX_MAX_DAY,
  clientHasWorkType,
  DEFAULT_CUSTOM_DUE_DAYS_OFFSET,
  formatOrdinal,
  isAdvanceTaxCompliance,
  MONTH_NAMES,
  previewUpcomingRuns,
} from '../../utils/compliance-schedule';
import { formatDate } from '../../utils/date.utils';

interface RecurringRuleModalProps {
  rule?: RecurringTaskRule;
  clients: Client[];
  staff: Staff[];
  complianceTypes: ComplianceType[];
  onClose: () => void;
  onSave: (rule: SaveRecurringRuleInput) => Promise<void>;
}

const RecurringRuleModal: React.FC<RecurringRuleModalProps> = ({
  rule,
  clients,
  staff,
  complianceTypes,
  onClose,
  onSave,
}) => {
  const todayISO = new Date().toISOString().split('T')[0];

  const [complianceTypeId, setComplianceTypeId] = useState(rule?.compliance_type_id || '');
  const [title, setTitle] = useState(rule?.title || '');
  const [description, setDescription] = useState(rule?.description || '');
  const [priority, setPriority] = useState<'low' | 'medium' | 'high'>(rule?.priority || 'medium');
  const [frequency, setFrequency] = useState<RecurringFrequency>(rule?.frequency || 'monthly');
  const [quarterTriggerMode, setQuarterTriggerMode] = useState<QuarterTriggerMode>(
    rule?.quarter_trigger_mode || 'post_quarter_end'
  );
  const [executionDay, setExecutionDay] = useState(rule?.execution_day || 1);
  const [executionMonth, setExecutionMonth] = useState(rule?.execution_month || 5);
  const [dueDaysOffset, setDueDaysOffset] = useState(
    rule?.due_days_offset ?? DEFAULT_CUSTOM_DUE_DAYS_OFFSET
  );
  const [startDate, setStartDate] = useState(rule?.start_date || todayISO);
  const [assignmentMode, setAssignmentMode] = useState<RecurringAssignmentMode>(
    rule?.assignment_mode || 'smart'
  );
  const [staffId, setStaffId] = useState(rule?.staff_id || '');
  const [selectedClients, setSelectedClients] = useState<string[]>(rule?.client_ids || []);
  const [isActive, setIsActive] = useState(rule?.is_active ?? true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedCompliance = useMemo(
    () => complianceTypes.find(ct => ct.id === complianceTypeId) || null,
    [complianceTypes, complianceTypeId]
  );

  const isAdvTaxSelected =
    frequency === 'quarterly' && quarterTriggerMode === 'quarter_end_month';

  const maxDayAllowed = isAdvTaxSelected ? ADVANCE_TAX_MAX_DAY : 31;
  const dayOptions = useMemo(
    () => Array.from({ length: maxDayAllowed }, (_, i) => i + 1),
    [maxDayAllowed]
  );

  const activeStaff = useMemo(() => staff.filter(s => s.is_active), [staff]);

  const groupedCompliances = useMemo(
    () =>
      complianceTypes
        .filter(ct => ct.frequency !== 'as_needed' || ct.code === 'OTHERS')
        .reduce((acc, ct) => {
          const cat = ct.category || 'Others';
          if (!acc[cat]) acc[cat] = [];
          acc[cat].push(ct);
          return acc;
        }, {} as Record<string, ComplianceType[]>),
    [complianceTypes]
  );

  const matchingClients = useMemo(() => {
    if (!selectedCompliance || selectedCompliance.code === 'OTHERS') return clients;
    return clients.filter(c => clientHasWorkType(c, selectedCompliance.code, complianceTypes));
  }, [clients, selectedCompliance, complianceTypes]);

  const handleComplianceChange = (nextId: string) => {
    setComplianceTypeId(nextId);
    const ct = complianceTypes.find(c => c.id === nextId);
    if (!ct) return;

    if (!rule) {
      setTitle(ct.name);
      const applicable =
        ct.code === 'OTHERS'
          ? clients.map(c => c.id)
          : clients.filter(c => clientHasWorkType(c, ct.code, complianceTypes)).map(c => c.id);
      setSelectedClients(applicable);
    }

    if (ct.frequency === 'monthly' || ct.frequency === 'quarterly' || ct.frequency === 'yearly') {
      setFrequency(ct.frequency);
    }

    if (isAdvanceTaxCompliance(ct)) {
      setQuarterTriggerMode('quarter_end_month');
      setExecutionDay(prev => Math.min(prev, ADVANCE_TAX_MAX_DAY));
    } else if (ct.frequency === 'quarterly') {
      setQuarterTriggerMode('post_quarter_end');
    }
  };

  const handleQuarterModeChange = (mode: QuarterTriggerMode) => {
    setQuarterTriggerMode(mode);
    if (mode === 'quarter_end_month' && executionDay > ADVANCE_TAX_MAX_DAY) {
      setExecutionDay(ADVANCE_TAX_MAX_DAY);
    }
  };

  const handleFrequencyChange = (nextFreq: RecurringFrequency) => {
    setFrequency(nextFreq);
    if (nextFreq === 'quarterly' && isAdvanceTaxCompliance(selectedCompliance)) {
      setQuarterTriggerMode('quarter_end_month');
      setExecutionDay(prev => Math.min(prev, ADVANCE_TAX_MAX_DAY));
    } else if (nextFreq !== 'quarterly') {
      setQuarterTriggerMode('post_quarter_end');
    }
  };

  const upcomingRuns = useMemo(() => {
    try {
      return previewUpcomingRuns(
        {
          frequency,
          execution_day: Math.min(executionDay, maxDayAllowed),
          execution_month: frequency === 'yearly' ? executionMonth : null,
          quarter_trigger_mode: frequency === 'quarterly' ? quarterTriggerMode : 'post_quarter_end',
          due_days_offset: dueDaysOffset,
        },
        selectedCompliance,
        startDate || todayISO,
        3
      );
    } catch {
      return [];
    }
  }, [
    frequency,
    executionDay,
    maxDayAllowed,
    executionMonth,
    quarterTriggerMode,
    dueDaysOffset,
    selectedCompliance,
    startDate,
    todayISO,
  ]);

  const toggleClient = (clientId: string) => {
    setSelectedClients(prev =>
      prev.includes(clientId) ? prev.filter(id => id !== clientId) : [...prev, clientId]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!title.trim()) {
      setError('Please enter a rule title.');
      return;
    }
    if (selectedClients.length === 0) {
      setError('Please select at least one client.');
      return;
    }
    if (assignmentMode === 'fixed_staff' && !staffId) {
      setError('Please choose a staff member or switch to Smart Auto-Assignment.');
      return;
    }

    setIsSaving(true);
    try {
      await onSave({
        compliance_type_id: complianceTypeId || null,
        compliance_category: selectedCompliance?.category || null,
        assignment_mode: assignmentMode,
        staff_id: assignmentMode === 'fixed_staff' ? staffId : null,
        title: title.trim(),
        description: description.trim() || null,
        priority,
        frequency,
        execution_day: Math.min(executionDay, maxDayAllowed),
        execution_month: frequency === 'yearly' ? executionMonth : null,
        quarter_trigger_mode: frequency === 'quarterly' ? quarterTriggerMode : 'post_quarter_end',
        due_days_offset: dueDaysOffset,
        start_date: startDate || todayISO,
        is_active: isActive,
        client_ids: selectedClients,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save recurring rule');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto shadow-2xl">
        <div className="sticky top-0 bg-white border-b border-gray-200 px-6 py-4 flex items-center justify-between z-10">
          <div className="flex items-center space-x-3">
            <div className="h-10 w-10 rounded-lg bg-gradient-to-br from-purple-500 to-indigo-600 flex items-center justify-center">
              <Repeat className="h-5 w-5 text-white" />
            </div>
            <div>
              <h2 className="text-xl font-semibold text-gray-900">
                {rule ? 'Edit' : 'Create'} Recurring Task Rule
              </h2>
              <p className="text-xs text-gray-600">
                Tasks are automatically created for the matching compliance period
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 hover:bg-gray-100 rounded-lg transition-colors"
          >
            <X className="h-5 w-5 text-gray-500" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-6">
          {/* Compliance & Title */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">
                Compliance Type
              </label>
              <select
                value={complianceTypeId}
                onChange={e => handleComplianceChange(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:outline-none bg-white"
              >
                <option value="">Custom Recurring Task</option>
                {Object.entries(groupedCompliances).map(([category, items]) => (
                  <optgroup key={category} label={category}>
                    {items.map(ct => (
                      <option key={ct.id} value={ct.id}>
                        {ct.name} ({ct.code})
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">
                Priority
              </label>
              <select
                value={priority}
                onChange={e => setPriority(e.target.value as 'low' | 'medium' | 'high')}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:outline-none bg-white"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">
              Rule / Task Base Title *
            </label>
            <input
              type="text"
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder="e.g., GSTR-1 Filing"
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:outline-none"
              required
            />
            <p className="text-xs text-gray-500 mt-1">
              The generated period (e.g., &ldquo;November 2026&rdquo;) is appended automatically.
            </p>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">
              Description (Optional)
            </label>
            <textarea
              value={description}
              onChange={e => setDescription(e.target.value)}
              rows={2}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:outline-none"
              placeholder="Instructions included on every generated task..."
            />
          </div>

          {/* Schedule Section */}
          <div className="bg-purple-50 border border-purple-200 rounded-xl p-4 space-y-4">
            <div className="flex items-center space-x-2">
              <Calendar className="h-5 w-5 text-purple-600" />
              <h3 className="font-semibold text-gray-900">Schedule Configuration</h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-gray-600 uppercase mb-1">
                  Frequency
                </label>
                <select
                  value={frequency}
                  onChange={e => handleFrequencyChange(e.target.value as RecurringFrequency)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-sm focus:ring-2 focus:ring-purple-500 focus:outline-none"
                >
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="yearly">Yearly</option>
                </select>
              </div>

              {frequency === 'yearly' && (
                <div>
                  <label className="block text-xs font-semibold text-gray-600 uppercase mb-1">
                    Month
                  </label>
                  <select
                    value={executionMonth}
                    onChange={e => setExecutionMonth(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-sm focus:ring-2 focus:ring-purple-500 focus:outline-none"
                  >
                    {MONTH_NAMES.map((name, idx) => (
                      <option key={name} value={idx + 1}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-gray-600 uppercase mb-1">
                  Day of Month {isAdvTaxSelected ? '(1–15)' : '(1–31)'}
                </label>
                <select
                  value={Math.min(executionDay, maxDayAllowed)}
                  onChange={e => setExecutionDay(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-sm focus:ring-2 focus:ring-purple-500 focus:outline-none"
                >
                  {dayOptions.map(day => (
                    <option key={day} value={day}>
                      {formatOrdinal(day)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-600 uppercase mb-1">
                  Start Date
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={e => setStartDate(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-sm focus:ring-2 focus:ring-purple-500 focus:outline-none"
                />
              </div>
            </div>

            {frequency === 'quarterly' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <label
                  className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer bg-white ${
                    quarterTriggerMode === 'post_quarter_end'
                      ? 'border-purple-600 ring-1 ring-purple-600'
                      : 'border-gray-200'
                  }`}
                >
                  <input
                    type="radio"
                    name="quarterTriggerMode"
                    checked={quarterTriggerMode === 'post_quarter_end'}
                    onChange={() => handleQuarterModeChange('post_quarter_end')}
                    className="mt-1 text-purple-600"
                  />
                  <div>
                    <div className="text-sm font-semibold text-gray-900">After Quarter Ends</div>
                    <div className="text-xs text-gray-500">
                      Runs in Jan, Apr, Jul, Oct (e.g., Jan creates Oct–Dec Q3 task)
                    </div>
                  </div>
                </label>

                <label
                  className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer bg-white ${
                    quarterTriggerMode === 'quarter_end_month'
                      ? 'border-purple-600 ring-1 ring-purple-600'
                      : 'border-gray-200'
                  }`}
                >
                  <input
                    type="radio"
                    name="quarterTriggerMode"
                    checked={quarterTriggerMode === 'quarter_end_month'}
                    onChange={() => handleQuarterModeChange('quarter_end_month')}
                    className="mt-1 text-purple-600"
                  />
                  <div>
                    <div className="text-sm font-semibold text-gray-900">
                      Advance Tax (Last Month of Quarter)
                    </div>
                    <div className="text-xs text-gray-500">
                      Runs 1st–15th of Mar, Jun, Sep, Dec for the active quarter
                    </div>
                  </div>
                </label>
              </div>
            )}

            {(!selectedCompliance || selectedCompliance.frequency === 'as_needed') && (
              <div className="max-w-xs">
                <label className="block text-xs font-semibold text-gray-600 uppercase mb-1">
                  Due Date Offset (days after creation)
                </label>
                <input
                  type="number"
                  min={0}
                  max={365}
                  value={dueDaysOffset}
                  onChange={e => setDueDaysOffset(Math.max(0, Number(e.target.value)))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-sm"
                />
              </div>
            )}

            {executionDay >= 29 && !isAdvTaxSelected && (
              <p className="text-xs text-purple-800 bg-purple-100 rounded-lg px-3 py-2">
                In shorter months (e.g., February or April), tasks will automatically generate on the last day of that month.
              </p>
            )}

            {upcomingRuns.length > 0 && (
              <div className="bg-white border border-purple-200 rounded-lg p-3 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-purple-700 uppercase">
                  <Sparkles className="h-3.5 w-3.5" />
                  Next 3 Scheduled Runs Preview
                </div>
                <ul className="space-y-1 text-xs text-gray-700">
                  {upcomingRuns.map(run => (
                    <li key={`${run.runDate}-${run.period.periodKey}`} className="flex flex-wrap justify-between gap-2">
                      <span>
                        <strong className="text-gray-900">{formatDate(run.runDate)}</strong> → creates{' '}
                        <span className="font-medium text-purple-700">{run.period.label}</span>
                      </span>
                      <span className="text-gray-500">Due {formatDate(run.dueDate)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Staff Allocation */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-gray-900 flex items-center gap-2">
              <Users className="h-4 w-4 text-blue-600" />
              Staff Allocation
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label
                className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer ${
                  assignmentMode === 'smart'
                    ? 'border-blue-600 bg-blue-50'
                    : 'border-gray-200 bg-white'
                }`}
              >
                <input
                  type="radio"
                  name="assignmentMode"
                  checked={assignmentMode === 'smart'}
                  onChange={() => setAssignmentMode('smart')}
                  className="mt-1 text-blue-600"
                />
                <div>
                  <div className="text-sm font-semibold text-gray-900">
                    Smart Assign (Same as AutoTask)
                  </div>
                  <div className="text-xs text-gray-600">
                    Uses Client-Staff Relations; falls back to random active staff
                  </div>
                </div>
              </label>

              <label
                className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer ${
                  assignmentMode === 'fixed_staff'
                    ? 'border-blue-600 bg-blue-50'
                    : 'border-gray-200 bg-white'
                }`}
              >
                <input
                  type="radio"
                  name="assignmentMode"
                  checked={assignmentMode === 'fixed_staff'}
                  onChange={() => setAssignmentMode('fixed_staff')}
                  className="mt-1 text-blue-600"
                />
                <div>
                  <div className="text-sm font-semibold text-gray-900">Fixed Staff Member</div>
                  <div className="text-xs text-gray-600">
                    Always assign generated tasks to one specific user
                  </div>
                </div>
              </label>
            </div>

            {assignmentMode === 'fixed_staff' && (
              <select
                value={staffId}
                onChange={e => setStaffId(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-sm"
                required
              >
                <option value="">Select staff member...</option>
                {activeStaff.map(member => (
                  <option key={member.id} value={member.user_id}>
                    {member.name} ({member.role})
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Client Selection */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-semibold text-gray-900 flex items-center gap-2">
                <Building className="h-4 w-4 text-blue-600" />
                Enrolled Clients ({selectedClients.length})
              </h3>
              <div className="flex items-center gap-3 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setSelectedClients(matchingClients.map(c => c.id))}
                  className="text-blue-600 hover:text-blue-800"
                >
                  Select All ({matchingClients.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedClients([])}
                  className="text-gray-500 hover:text-gray-700"
                >
                  Clear
                </button>
              </div>
            </div>
            <div className="max-h-52 overflow-y-auto border border-gray-200 rounded-lg bg-gray-50/40 divide-y divide-gray-100">
              {matchingClients.length === 0 ? (
                <div className="p-4 text-sm text-gray-500 text-center">
                  No clients match this compliance category.
                </div>
              ) : (
                matchingClients.map(client => (
                  <label
                    key={client.id}
                    className="flex items-center gap-3 px-3 py-2.5 hover:bg-white cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={selectedClients.includes(client.id)}
                      onChange={() => toggleClient(client.id)}
                      className="rounded border-gray-300 text-purple-600 focus:ring-purple-500 h-4 w-4"
                    />
                    <span className="text-sm font-medium text-gray-900 flex-1 truncate">
                      {client.name}
                    </span>
                    <div className="flex gap-1">
                      {client.work_types.slice(0, 2).map(wt => (
                        <span
                          key={wt}
                          className="text-[10px] px-2 py-0.5 rounded-full bg-blue-50 text-blue-600 border border-blue-100"
                        >
                          {wt}
                        </span>
                      ))}
                    </div>
                  </label>
                ))
              )}
            </div>
          </div>

          {/* Active toggle */}
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={isActive}
              onChange={e => setIsActive(e.target.checked)}
              className="h-4 w-4 text-purple-600 border-gray-300 rounded focus:ring-purple-500"
            />
            <span className="text-sm font-medium text-gray-700">
              Active (automatically generate tasks on schedule)
            </span>
          </label>

          {error && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700 flex items-center gap-2">
              <AlertCircle className="h-4 w-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex gap-3 pt-4 border-t border-gray-200">
            <button
              type="submit"
              disabled={isSaving}
              className="flex-1 bg-purple-600 text-white py-2.5 px-4 rounded-lg hover:bg-purple-700 transition-colors disabled:opacity-50 font-semibold"
            >
              {isSaving ? 'Saving...' : rule ? 'Update Rule' : 'Create Recurring Rule'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex-1 bg-white border border-gray-300 text-gray-700 py-2.5 px-4 rounded-lg hover:bg-gray-50 transition-colors font-medium"
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default RecurringRuleModal;
