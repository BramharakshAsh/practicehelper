import React, { useMemo, useState } from 'react';
import { Repeat, X, CheckCircle, AlertCircle } from 'lucide-react';
import { Client, RecurringTaskRule } from '../../types';
import { describeSchedule } from '../../utils/compliance-schedule';

interface RecurringEnrollmentModalProps {
  client: Client;
  matchingRules: RecurringTaskRule[];
  onClose: () => void;
  onConfirm: (ruleIds: string[]) => Promise<void>;
}

const RecurringEnrollmentModal: React.FC<RecurringEnrollmentModalProps> = ({
  client,
  matchingRules,
  onClose,
  onConfirm,
}) => {
  const [step, setStep] = useState<'prompt' | 'select'>('prompt');
  const [selectedRuleIds, setSelectedRuleIds] = useState<string[]>(
    matchingRules.map(r => r.id)
  );
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const groupedRules = useMemo(() => {
    return matchingRules.reduce((acc, rule) => {
      const group = rule.compliance_category || rule.compliance_type?.category || 'General';
      if (!acc[group]) acc[group] = [];
      acc[group].push(rule);
      return acc;
    }, {} as Record<string, RecurringTaskRule[]>);
  }, [matchingRules]);

  const toggleRule = (ruleId: string) => {
    setSelectedRuleIds(prev =>
      prev.includes(ruleId) ? prev.filter(id => id !== ruleId) : [...prev, ruleId]
    );
  };

  const handleEnroll = async () => {
    if (selectedRuleIds.length === 0) {
      onClose();
      return;
    }
    setIsSaving(true);
    setError(null);
    try {
      await onConfirm(selectedRuleIds);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to enroll client in selected rules');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl w-full max-w-lg shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-purple-100 rounded-lg">
              <Repeat className="h-5 w-5 text-purple-600" />
            </div>
            <div>
              <h3 className="text-lg font-semibold text-gray-900">
                Include in Recurring Tasks?
              </h3>
              <p className="text-xs text-gray-500">{client.name}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 hover:bg-gray-100 rounded-lg"
          >
            <X className="h-5 w-5 text-gray-500" />
          </button>
        </div>

        {step === 'prompt' ? (
          <div className="p-6 space-y-5">
            <p className="text-sm text-gray-700 leading-relaxed">
              You have{' '}
              <strong className="text-gray-900">
                {matchingRules.length} active recurring task rule
                {matchingRules.length === 1 ? '' : 's'}
              </strong>{' '}
              matching <strong className="text-gray-900">{client.name}</strong>&rsquo;s work types (
              <span className="font-medium text-purple-700">
                {Object.keys(groupedRules).join(', ')}
              </span>
              ). Would you like to include this client in recurring tasks?
            </p>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setStep('select')}
                className="flex-1 bg-purple-600 text-white py-2.5 px-4 rounded-lg hover:bg-purple-700 transition-colors font-semibold text-sm"
              >
                Yes, Choose Tasks
              </button>
              <button
                type="button"
                onClick={onClose}
                className="flex-1 bg-white border border-gray-300 text-gray-700 py-2.5 px-4 rounded-lg hover:bg-gray-50 transition-colors font-medium text-sm"
              >
                No, Skip
              </button>
            </div>
          </div>
        ) : (
          <div className="p-6 space-y-4">
            <p className="text-xs text-gray-600">
              Select the exact recurring task types to enable for{' '}
              <strong className="text-gray-900">{client.name}</strong>:
            </p>

            <div className="max-h-72 overflow-y-auto space-y-4 pr-1">
              {Object.entries(groupedRules).map(([category, rules]) => (
                <div key={category} className="border border-gray-200 rounded-lg overflow-hidden">
                  <div className="bg-gray-50 px-3 py-2 text-xs font-bold text-gray-700 uppercase tracking-wide border-b border-gray-200">
                    {category}
                  </div>
                  <div className="divide-y divide-gray-100">
                    {rules.map(rule => (
                      <label
                        key={rule.id}
                        className="flex items-start gap-3 px-3 py-2.5 hover:bg-purple-50/40 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={selectedRuleIds.includes(rule.id)}
                          onChange={() => toggleRule(rule.id)}
                          className="mt-0.5 rounded border-gray-300 text-purple-600 focus:ring-purple-500 h-4 w-4"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium text-gray-900">{rule.title}</div>
                          <div className="text-xs text-gray-500">
                            {describeSchedule(rule)}
                          </div>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {error && (
              <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-700 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 flex-shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={handleEnroll}
                disabled={isSaving}
                className="flex-1 bg-purple-600 text-white py-2.5 px-4 rounded-lg hover:bg-purple-700 transition-colors disabled:opacity-50 font-semibold text-sm flex items-center justify-center gap-2"
              >
                <CheckCircle className="h-4 w-4" />
                <span>
                  {isSaving
                    ? 'Enrolling...'
                    : `Include in ${selectedRuleIds.length} Rule${selectedRuleIds.length === 1 ? '' : 's'}`}
                </span>
              </button>
              <button
                type="button"
                onClick={onClose}
                disabled={isSaving}
                className="bg-white border border-gray-300 text-gray-700 py-2.5 px-4 rounded-lg hover:bg-gray-50 transition-colors font-medium text-sm"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default RecurringEnrollmentModal;
