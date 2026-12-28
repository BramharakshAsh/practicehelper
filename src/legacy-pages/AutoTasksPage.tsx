import * as React from 'react';
import { useCallback, useEffect, useState } from 'react';
import { useClients } from '../hooks/useClients';
import { useStaff } from '../hooks/useStaff';
import { useCompliance } from '../hooks/useCompliance';
import { useTasks } from '../hooks/useTasks';
import { useAuthStore } from '../store/auth.store';
import { RecurringRuleRunLog, RecurringTaskRule, Task } from '../types';
import AutoTaskModal from '../components/Tasks/AutoTaskModal';
import DefineClientStaffRelation from '../components/Tasks/DefineClientStaffRelation';
import RecurringRuleModal from '../components/Tasks/RecurringRuleModal';
import {
  Zap,
  Users,
  FileText,
  CheckSquare,
  PieChart,
  Building,
  Repeat,
  Plus,
  Play,
  Edit2,
  Trash2,
  Power,
  PowerOff,
  History,
  X,
  Lock,
} from 'lucide-react';
import { SubscriptionService } from '../services/subscription.service';
import {
  recurringTasksService,
  SaveRecurringRuleInput,
} from '../services/recurring-tasks.service';
import { computePeriodForRun, describeSchedule } from '../utils/compliance-schedule';
import { formatDate, formatDateTime } from '../utils/date.utils';

const AutoTasksPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'auto' | 'recurring'>('auto');
  const [showAutoTaskModal, setShowAutoTaskModal] = useState(false);
  const [showRelationsModal, setShowRelationsModal] = useState(false);
  const [selectedComplianceCode, setSelectedComplianceCode] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);

  // Recurring rules state
  const [recurringRules, setRecurringRules] = useState<RecurringTaskRule[]>([]);
  const [isLoadingRules, setIsLoadingRules] = useState(false);
  const [rulesError, setRulesError] = useState<string | null>(null);
  const [showRecurringModal, setShowRecurringModal] = useState(false);
  const [editingRule, setEditingRule] = useState<RecurringTaskRule | undefined>();
  const [runningRuleId, setRunningRuleId] = useState<string | null>(null);
  const [runFeedback, setRunFeedback] = useState<string | null>(null);
  const [historyLogs, setHistoryLogs] = useState<RecurringRuleRunLog[] | null>(null);
  const [historyRuleTitle, setHistoryRuleTitle] = useState<string>('');

  const { clients } = useClients();
  const { staff } = useStaff();
  const { complianceTypes } = useCompliance();
  const { createBulkTasks, refetch: refetchTasks } = useTasks();
  const { user, firm } = useAuthStore();

  const canManageRules = user?.role === 'partner' || user?.role === 'manager';
  const { allowed: canRunAuto, nextRunDate } = SubscriptionService.canRunAutoTasks(firm);
  const limits = SubscriptionService.getLimits(firm);
  const activeRulesCount = recurringRules.filter(r => r.is_active).length;
  const canCreateActiveRule = SubscriptionService.canAddRecurringRule(firm, activeRulesCount);

  const loadRecurringRules = useCallback(async () => {
    setIsLoadingRules(true);
    setRulesError(null);
    try {
      const rules = await recurringTasksService.getRecurringRules();
      setRecurringRules(rules);
    } catch (err) {
      setRulesError(err instanceof Error ? err.message : 'Failed to load recurring rules');
    } finally {
      setIsLoadingRules(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'recurring') {
      loadRecurringRules();
    }
  }, [activeTab, loadRecurringRules]);

  const handleAutoTaskGeneration = async (
    newTasks: Omit<Task, 'id' | 'created_at' | 'updated_at'>[]
  ) => {
    const tasksWithAssignment = newTasks.map(task => ({
      ...task,
      assigned_by: user?.id || '',
    }));
    await createBulkTasks(tasksWithAssignment);
    if (firm?.id) {
      await SubscriptionService.updateLastAutoTaskRun(firm.id);
    }
  };

  const handleSaveRecurringRule = async (input: SaveRecurringRuleInput) => {
    if (editingRule) {
      await recurringTasksService.updateRecurringRule(editingRule.id, input);
    } else {
      await recurringTasksService.createRecurringRule(input);
    }
    setEditingRule(undefined);
    await loadRecurringRules();
  };

  const handleToggleRule = async (rule: RecurringTaskRule) => {
    if (!rule.is_active && !canCreateActiveRule) {
      alert(
        `Free tier allows up to ${limits.maxRecurringRules} active recurring rules. Upgrade to Growth for unlimited rules.`
      );
      return;
    }
    try {
      await recurringTasksService.toggleRuleStatus(rule.id, !rule.is_active);
      await loadRecurringRules();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to update rule status');
    }
  };

  const handleDeleteRule = async (rule: RecurringTaskRule) => {
    if (!confirm(`Delete recurring rule "${rule.title}"? Previously generated tasks will remain.`)) {
      return;
    }
    try {
      await recurringTasksService.deleteRecurringRule(rule.id);
      await loadRecurringRules();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to delete rule');
    }
  };

  const handleRunRuleNow = async (rule: RecurringTaskRule) => {
    setRunningRuleId(rule.id);
    setRunFeedback(null);
    setRulesError(null);
    try {
      const result = await recurringTasksService.runRuleNow(rule.id, false);
      setRunFeedback(
        `"${rule.title}" (${result.period_label}): created ${result.tasks_created} task(s), skipped ${result.tasks_skipped_duplicate} duplicate(s).`
      );
      await Promise.all([loadRecurringRules(), refetchTasks()]);
    } catch (err) {
      setRulesError(err instanceof Error ? err.message : 'Failed to execute rule');
    } finally {
      setRunningRuleId(null);
    }
  };

  const handleOpenHistory = async (rule: RecurringTaskRule) => {
    try {
      setHistoryRuleTitle(rule.title);
      const logs = await recurringTasksService.getRunLogs(rule.id, 20);
      setHistoryLogs(logs);
    } catch (err) {
      setRulesError(err instanceof Error ? err.message : 'Failed to load run history');
    }
  };

  const categoryStyles: Record<string, { icon: React.ElementType; color: string }> = {
    GST: { icon: FileText, color: 'bg-orange-50 text-orange-600' },
    TDS: { icon: PieChart, color: 'bg-blue-50 text-blue-600' },
    'Income Tax': { icon: FileText, color: 'bg-indigo-50 text-indigo-600' },
    Audit: { icon: CheckSquare, color: 'bg-red-50 text-red-600' },
    ROC: { icon: Building, color: 'bg-purple-50 text-purple-600' },
    Payroll: { icon: Users, color: 'bg-green-50 text-green-600' },
    Others: { icon: Zap, color: 'bg-gray-50 text-gray-600' },
  };

  const dynamicCategories = Array.from(
    new Set(complianceTypes.map(ct => ct.category || 'Others'))
  ).sort();

  const tileConfig = dynamicCategories.map(cat => ({
    code: cat,
    label: cat,
    icon: categoryStyles[cat]?.icon || Zap,
    color: categoryStyles[cat]?.color || 'bg-gray-50 text-gray-600',
  }));

  const handleTileClick = (code: string) => {
    if (!canRunAuto) {
      alert(
        `Auto task generation is limited. Next run available on ${nextRunDate?.toLocaleDateString()}.\n\nUpgrade to Growth for unlimited runs.`
      );
      return;
    }
    if (dynamicCategories.includes(code)) {
      setSelectedCategory(code);
    } else {
      setSelectedComplianceCode(code);
      setShowAutoTaskModal(true);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Auto Task Generation</h2>
          <p className="text-gray-600 mt-1">
            Generate compliance tasks in one click or schedule them automatically
          </p>
        </div>
        <div className="flex items-center gap-3">
          {activeTab === 'auto' && selectedCategory && (
            <button
              onClick={() => setSelectedCategory(null)}
              className="bg-white border border-gray-300 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-50 transition-colors"
            >
              Back to Categories
            </button>
          )}
          <button
            onClick={() => setShowRelationsModal(true)}
            className="flex items-center gap-2 bg-white border border-gray-300 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-50 transition-colors shadow-sm"
          >
            <Users className="h-4 w-4" />
            Define Client-Staff Relations
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-gray-200">
        <button
          onClick={() => setActiveTab('auto')}
          className={`flex items-center gap-2 px-5 py-3 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'auto'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-gray-500 hover:text-gray-700'
          }`}
        >
          <Zap className="h-4 w-4" />
          One-Time Auto Generate
        </button>
        <button
          onClick={() => setActiveTab('recurring')}
          className={`flex items-center gap-2 px-5 py-3 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'recurring'
              ? 'border-purple-600 text-purple-600'
              : 'border-transparent text-gray-500 hover:text-gray-700'
          }`}
        >
          <Repeat className="h-4 w-4" />
          Recurring Rules
        </button>
      </div>

      {activeTab === 'auto' ? (
        <div className="space-y-6">
          {!canRunAuto && (
            <p className="text-xs text-red-500 font-bold">
              Run limit reached. Next run available: {nextRunDate?.toLocaleDateString()}
            </p>
          )}

          {selectedCategory && (
            <div className="bg-blue-50 border border-blue-100 rounded-xl p-6">
              <h3 className="text-lg font-bold text-gray-900 mb-4 flex items-center gap-2">
                {categoryStyles[selectedCategory]?.icon &&
                  React.createElement(categoryStyles[selectedCategory].icon, {
                    className: 'h-5 w-5 text-blue-600',
                  })}
                Select Sub Compliance for {selectedCategory}
              </h3>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {complianceTypes
                  .filter(ct => ct.category === selectedCategory)
                  .map(ct => (
                    <button
                      key={ct.id}
                      onClick={() => {
                        setSelectedComplianceCode(ct.code);
                        setShowAutoTaskModal(true);
                      }}
                      className="p-4 bg-white border border-gray-200 rounded-lg shadow-sm hover:shadow-md hover:border-blue-300 transition-all text-left group"
                    >
                      <div className="text-sm font-bold text-gray-900 group-hover:text-blue-600">
                        {ct.name}
                      </div>
                      <div className="text-[10px] text-gray-500 mt-1 uppercase tracking-wider">
                        {ct.code}
                      </div>
                      <div className="text-[10px] text-blue-600 font-medium mt-2">
                        {ct.frequency}
                      </div>
                    </button>
                  ))}
                <button
                  onClick={() => {
                    setSelectedComplianceCode(selectedCategory);
                    setShowAutoTaskModal(true);
                  }}
                  className="p-4 bg-blue-600 text-white rounded-lg shadow-sm hover:bg-blue-700 transition-all text-left flex flex-col justify-center"
                >
                  <div className="text-sm font-bold">Generate All</div>
                  <div className="text-[10px] opacity-80">All {selectedCategory} forms</div>
                </button>
              </div>
            </div>
          )}

          {!selectedCategory && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
              {tileConfig.map(tile => (
                <button
                  key={tile.code}
                  onClick={() => handleTileClick(tile.code)}
                  disabled={!canRunAuto}
                  className={`p-6 rounded-xl border border-gray-200 shadow-sm text-left group transition-all ${
                    canRunAuto
                      ? 'bg-white hover:shadow-md hover:scale-[1.02] cursor-pointer'
                      : 'bg-gray-50 opacity-60 cursor-not-allowed'
                  }`}
                >
                  <div
                    className={`p-3 rounded-lg w-fit mb-4 ${
                      canRunAuto ? tile.color : 'bg-gray-200 text-gray-400'
                    }`}
                  >
                    <tile.icon className="h-6 w-6" />
                  </div>
                  <h3
                    className={`text-lg font-semibold ${
                      canRunAuto ? 'text-gray-900' : 'text-gray-500'
                    }`}
                  >
                    {tile.label}
                  </h3>
                  <p className="text-sm text-gray-500 mt-1">Generate tasks</p>
                </button>
              ))}

              <button
                onClick={() => handleTileClick('ALL')}
                disabled={!canRunAuto}
                className={`p-6 rounded-xl border border-gray-200 shadow-sm text-left group transition-all ${
                  canRunAuto
                    ? 'bg-white hover:shadow-md hover:scale-[1.02] cursor-pointer'
                    : 'bg-gray-50 opacity-60 cursor-not-allowed'
                }`}
              >
                <div
                  className={`p-3 rounded-lg w-fit mb-4 ${
                    canRunAuto ? 'bg-gray-50 text-gray-600' : 'bg-gray-200 text-gray-400'
                  }`}
                >
                  <Zap className="h-6 w-6" />
                </div>
                <h3
                  className={`text-lg font-semibold ${
                    canRunAuto ? 'text-gray-900' : 'text-gray-500'
                  }`}
                >
                  Custom / All
                </h3>
                <p className="text-sm text-gray-500 mt-1">Select manually</p>
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold text-gray-900">Recurring Task Rules</h3>
              <p className="text-sm text-gray-600">
                Runs daily at 6:45 AM IST.{' '}
                {limits.maxRecurringRules !== Infinity && (
                  <span className="font-medium text-purple-700">
                    Free plan: {activeRulesCount} / {limits.maxRecurringRules} active rule(s)
                  </span>
                )}
              </p>
            </div>
            {canManageRules && (
              <button
                onClick={() => {
                  if (!canCreateActiveRule) {
                    alert(
                      `Free tier allows up to ${limits.maxRecurringRules} active recurring rules. Upgrade to Growth for unlimited rules.`
                    );
                    return;
                  }
                  setEditingRule(undefined);
                  setShowRecurringModal(true);
                }}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg transition-colors font-medium ${
                  canCreateActiveRule
                    ? 'bg-purple-600 text-white hover:bg-purple-700'
                    : 'bg-gray-200 text-gray-500 cursor-not-allowed'
                }`}
              >
                {canCreateActiveRule ? <Plus className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
                <span>New Recurring Rule</span>
              </button>
            )}
          </div>

          {runFeedback && (
            <div className="bg-green-50 border border-green-200 text-green-800 rounded-lg px-4 py-3 text-sm">
              {runFeedback}
            </div>
          )}
          {rulesError && (
            <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm">
              {rulesError}
            </div>
          )}

          {isLoadingRules ? (
            <div className="bg-white rounded-xl border border-gray-200 p-10 text-center">
              <div className="animate-spin h-8 w-8 border-4 border-purple-600 border-t-transparent rounded-full mx-auto" />
              <p className="text-gray-600 mt-3 text-sm">Loading recurring rules...</p>
            </div>
          ) : recurringRules.length === 0 ? (
            <div className="bg-white rounded-xl border border-gray-200 p-10 text-center">
              <Repeat className="h-12 w-12 text-gray-300 mx-auto mb-3" />
              <h4 className="font-semibold text-gray-900 mb-1">No Recurring Rules Yet</h4>
              <p className="text-gray-600 text-sm">
                Create a monthly, quarterly, Advance Tax, or yearly rule to automate task creation.
              </p>
            </div>
          ) : (
            <div className="bg-white rounded-xl border border-gray-200 overflow-x-auto">
              <table className="w-full text-left">
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th className="px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Rule</th>
                    <th className="px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Clients</th>
                    <th className="px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Schedule</th>
                    <th className="px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Next Run</th>
                    <th className="px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Status</th>
                    <th className="px-4 py-3 text-xs font-semibold text-gray-500 uppercase text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {recurringRules.map(rule => {
                    const nextPeriod = computePeriodForRun(
                      rule.next_run_date,
                      rule.frequency,
                      rule.quarter_trigger_mode
                    );
                    const enrolledCount = rule.client_ids?.length || 0;
                    return (
                      <tr key={rule.id} className="hover:bg-gray-50">
                        <td className="px-4 py-3">
                          <div className="text-sm font-semibold text-gray-900">{rule.title}</div>
                          <div className="text-xs text-gray-500 flex items-center gap-2 mt-0.5">
                            {rule.compliance_category && (
                              <span className="px-1.5 py-0.5 bg-blue-50 text-blue-600 rounded">
                                {rule.compliance_category}
                              </span>
                            )}
                            <span className="capitalize">{rule.assignment_mode === 'smart' ? 'Smart assign' : 'Fixed staff'}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-700">
                          {enrolledCount} client{enrolledCount === 1 ? '' : 's'}
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-900">
                          {describeSchedule(rule)}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <div className="font-semibold text-gray-900">
                            {formatDate(rule.next_run_date)}
                          </div>
                          <div className="text-purple-700">{nextPeriod.label}</div>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex px-2 py-0.5 text-xs font-medium rounded-full ${
                              rule.is_active
                                ? 'bg-green-100 text-green-800'
                                : 'bg-gray-100 text-gray-700'
                            }`}
                          >
                            {rule.is_active ? 'Active' : 'Paused'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1">
                            {canManageRules && (
                              <>
                                <button
                                  onClick={() => handleRunRuleNow(rule)}
                                  disabled={runningRuleId === rule.id}
                                  className="p-1.5 hover:bg-purple-50 text-purple-600 rounded transition-colors disabled:opacity-50"
                                  title="Run Now"
                                >
                                  <Play className="h-4 w-4" />
                                </button>
                                <button
                                  onClick={() => handleOpenHistory(rule)}
                                  className="p-1.5 hover:bg-gray-100 text-gray-600 rounded transition-colors"
                                  title="Run History"
                                >
                                  <History className="h-4 w-4" />
                                </button>
                                <button
                                  onClick={() => {
                                    setEditingRule(rule);
                                    setShowRecurringModal(true);
                                  }}
                                  className="p-1.5 hover:bg-blue-50 text-blue-600 rounded transition-colors"
                                  title="Edit"
                                >
                                  <Edit2 className="h-4 w-4" />
                                </button>
                                <button
                                  onClick={() => handleToggleRule(rule)}
                                  className="p-1.5 hover:bg-gray-100 rounded transition-colors"
                                  title={rule.is_active ? 'Pause' : 'Activate'}
                                >
                                  {rule.is_active ? (
                                    <PowerOff className="h-4 w-4 text-gray-600" />
                                  ) : (
                                    <Power className="h-4 w-4 text-green-600" />
                                  )}
                                </button>
                                <button
                                  onClick={() => handleDeleteRule(rule)}
                                  className="p-1.5 hover:bg-red-50 text-red-600 rounded transition-colors"
                                  title="Delete"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Modals */}
      {showAutoTaskModal && (
        <AutoTaskModal
          clients={clients}
          staff={staff}
          complianceTypes={complianceTypes}
          initialComplianceCode={selectedComplianceCode}
          onClose={() => {
            setShowAutoTaskModal(false);
            setSelectedComplianceCode(null);
          }}
          onGenerate={handleAutoTaskGeneration}
        />
      )}

      {showRelationsModal && (
        <DefineClientStaffRelation
          clients={clients}
          staff={staff}
          onClose={() => setShowRelationsModal(false)}
        />
      )}

      {showRecurringModal && (
        <RecurringRuleModal
          rule={editingRule}
          clients={clients}
          staff={staff}
          complianceTypes={complianceTypes}
          onClose={() => {
            setShowRecurringModal(false);
            setEditingRule(undefined);
          }}
          onSave={handleSaveRecurringRule}
        />
      )}

      {historyLogs !== null && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl w-full max-w-2xl max-h-[80vh] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 sticky top-0 bg-white">
              <h3 className="text-lg font-semibold text-gray-900">
                Run History — {historyRuleTitle}
              </h3>
              <button
                onClick={() => setHistoryLogs(null)}
                className="p-1.5 hover:bg-gray-100 rounded-lg"
              >
                <X className="h-5 w-5 text-gray-500" />
              </button>
            </div>
            <div className="p-6">
              {historyLogs.length === 0 ? (
                <p className="text-sm text-gray-500 text-center py-6">No runs recorded yet.</p>
              ) : (
                <div className="space-y-3">
                  {historyLogs.map(log => (
                    <div
                      key={log.id}
                      className="border border-gray-200 rounded-lg p-3 text-sm space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-gray-900">
                          {log.details.period_label} ({log.details.trigger})
                        </span>
                        <span
                          className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                            log.status === 'success'
                              ? 'bg-green-100 text-green-800'
                              : log.status === 'partial'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-red-100 text-red-800'
                          }`}
                        >
                          {log.status}
                        </span>
                      </div>
                      <div className="text-xs text-gray-600">
                        {formatDateTime(log.created_at)} · Created: {log.details.tasks_created} ·
                        Skipped duplicates: {log.details.tasks_skipped_duplicate} · Smart:{' '}
                        {log.details.smart_assigned} · Random: {log.details.random_assigned}
                      </div>
                      {log.details.errors && log.details.errors.length > 0 && (
                        <div className="text-xs text-red-600 pt-1">
                          {log.details.errors.join(' | ')}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AutoTasksPage;
