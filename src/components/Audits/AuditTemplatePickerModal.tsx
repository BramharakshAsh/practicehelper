import React, { useMemo, useState } from 'react';
import { X, Search, Trash2, AlertCircle, FileCheck, Plus } from 'lucide-react';
import { AuditPlanTemplate } from '../../types';
import { useAuthStore } from '../../store/auth.store';
import { formatDate } from '../../utils/date.utils';

interface AuditTemplatePickerModalProps {
  taskTitle?: string;
  templates: AuditPlanTemplate[];
  isLoadingTemplates?: boolean;
  isCreating?: boolean;
  limitReached?: boolean;
  error?: string | null;
  onSelect: (templateId: string | null) => void | Promise<void>;
  onDeleteTemplate?: (templateId: string) => Promise<void>;
  onClose: () => void;
}

const AuditTemplatePickerModal: React.FC<AuditTemplatePickerModalProps> = ({
  taskTitle,
  templates,
  isLoadingTemplates = false,
  isCreating = false,
  limitReached = false,
  error = null,
  onSelect,
  onDeleteTemplate,
  onClose,
}) => {
  const { user } = useAuthStore();
  const canDeleteTemplates = user?.role === 'partner' || user?.role === 'manager';

  const [searchTerm, setSearchTerm] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const filteredTemplates = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    if (!query) return templates;
    return templates.filter(
      t =>
        t.name.toLowerCase().includes(query) ||
        (t.description || '').toLowerCase().includes(query)
    );
  }, [templates, searchTerm]);

  const firmTemplates = useMemo(
    () => filteredTemplates.filter(t => t.firm_id !== null && t.firm_id !== undefined),
    [filteredTemplates]
  );

  const systemTemplates = useMemo(
    () => filteredTemplates.filter(t => t.firm_id === null || t.firm_id === undefined),
    [filteredTemplates]
  );

  const handleDeleteClick = async (e: React.MouseEvent, templateId: string) => {
    e.stopPropagation();
    if (!onDeleteTemplate) return;

    if (confirmDeleteId !== templateId) {
      setConfirmDeleteId(templateId);
      return;
    }

    setDeletingId(templateId);
    setLocalError(null);
    try {
      await onDeleteTemplate(templateId);
      setConfirmDeleteId(null);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to delete template.');
    } finally {
      setDeletingId(null);
    }
  };

  const displayError = error || localError;

  const renderTemplateCard = (template: AuditPlanTemplate, isSystem: boolean) => {
    const itemCount = template.items_count ?? 0;
    const isConfirming = confirmDeleteId === template.id;
    const isDeleting = deletingId === template.id;

    return (
      <div
        key={template.id}
        role="button"
        tabIndex={0}
        onClick={() => {
          if (!isCreating && !isDeleting) onSelect(template.id);
        }}
        onKeyDown={e => {
          if ((e.key === 'Enter' || e.key === ' ') && !isCreating && !isDeleting) {
            e.preventDefault();
            onSelect(template.id);
          }
        }}
        className={`w-full text-left p-4 rounded-xl border border-gray-200 hover:border-blue-500 hover:shadow-md transition-all group bg-white cursor-pointer ${
          isCreating ? 'opacity-60 pointer-events-none' : ''
        }`}
      >
        <div className="flex justify-between items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-bold text-gray-900 group-hover:text-blue-600 truncate">
                {template.name}
              </span>
              {isSystem && (
                <span className="bg-blue-100 text-blue-700 text-[10px] font-bold px-2 py-0.5 rounded flex-shrink-0">
                  SYSTEM
                </span>
              )}
              <span className="bg-gray-100 text-gray-600 text-[10px] font-semibold px-2 py-0.5 rounded flex-shrink-0">
                {itemCount} {itemCount === 1 ? 'item' : 'items'}
              </span>
            </div>
            <p className="text-xs text-gray-500 mt-1 line-clamp-2">
              {template.description || 'No description'}
            </p>
            {!isSystem && template.created_at && (
              <p className="text-[10px] text-gray-400 mt-1.5">
                Saved {formatDate(template.created_at)}
              </p>
            )}
          </div>

          {!isSystem && canDeleteTemplates && onDeleteTemplate && (
            <button
              type="button"
              disabled={isDeleting}
              onClick={e => handleDeleteClick(e, template.id)}
              className={`px-2 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1 flex-shrink-0 ${
                isConfirming
                  ? 'bg-red-600 text-white hover:bg-red-700'
                  : 'text-gray-400 hover:text-red-600 hover:bg-red-50'
              }`}
              title={isConfirming ? 'Click again to confirm deletion' : 'Delete template'}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {isConfirming && <span>{isDeleting ? 'Deleting...' : 'Confirm'}</span>}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 bg-black/50 z-[60] flex items-center justify-center p-4 backdrop-blur-sm"
      onClick={e => {
        e.stopPropagation();
        if (!isCreating) onClose();
      }}
    >
      <div
        className="bg-white rounded-xl shadow-2xl max-w-xl w-full overflow-hidden animate-in fade-in zoom-in-95 duration-200"
        onClick={e => e.stopPropagation()}
      >
        <div className="p-6 border-b border-gray-100 flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2 bg-blue-50 rounded-lg flex-shrink-0">
              <FileCheck className="h-5 w-5 text-blue-600" />
            </div>
            <div>
              <h3 className="text-xl font-bold text-gray-900">Select Audit Template</h3>
              <p className="text-sm text-gray-500 mt-0.5">
                {taskTitle
                  ? `Choose a template for "${taskTitle}" or start with an empty workspace.`
                  : 'Choose a template to structure your new audit workspace.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isCreating}
            onClick={onClose}
            className="p-1.5 hover:bg-gray-100 rounded-lg transition-colors text-gray-500 disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6 max-h-[65vh] overflow-y-auto space-y-4">
          {displayError && (
            <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              <AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
              <span>{displayError}</span>
            </div>
          )}

          {isCreating ? (
            <div className="flex flex-col items-center justify-center py-10">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mb-4" />
              <p className="text-gray-700 font-semibold">Creating Audit Workspace...</p>
              <p className="text-xs text-gray-400 mt-1">
                Applying checklist items. This may take a moment for large templates.
              </p>
            </div>
          ) : limitReached ? null : isLoadingTemplates ? (
            <div className="flex flex-col items-center justify-center py-10">
              <div className="animate-spin rounded-full h-7 w-7 border-b-2 border-blue-600 mb-3" />
              <p className="text-sm text-gray-500">Loading saved templates...</p>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onSelect(null)}
                className="w-full text-left p-4 rounded-xl border-2 border-dashed border-gray-300 hover:border-blue-500 hover:bg-blue-50 transition-all group flex items-center gap-3"
              >
                <div className="p-2 rounded-lg bg-gray-100 group-hover:bg-blue-100 text-gray-500 group-hover:text-blue-600">
                  <Plus className="h-4 w-4" />
                </div>
                <div>
                  <div className="font-bold text-gray-700 group-hover:text-blue-700">
                    Continue without Template
                  </div>
                  <div className="text-xs text-gray-500 mt-0.5">
                    Start with an empty audit workspace
                  </div>
                </div>
              </button>

              {templates.length > 4 && (
                <div className="relative">
                  <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={e => setSearchTerm(e.target.value)}
                    placeholder="Search templates..."
                    className="w-full pl-9 pr-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              )}

              {firmTemplates.length > 0 && (
                <div className="space-y-2.5">
                  <h4 className="text-[11px] font-bold uppercase tracking-wider text-gray-500">
                    Your Firm&rsquo;s Saved Templates ({firmTemplates.length})
                  </h4>
                  {firmTemplates.map(t => renderTemplateCard(t, false))}
                </div>
              )}

              {systemTemplates.length > 0 && (
                <div className="space-y-2.5">
                  <h4 className="text-[11px] font-bold uppercase tracking-wider text-gray-500">
                    System Preset Templates ({systemTemplates.length})
                  </h4>
                  {systemTemplates.map(t => renderTemplateCard(t, true))}
                </div>
              )}

              {filteredTemplates.length === 0 && templates.length > 0 && (
                <p className="text-center text-sm text-gray-500 py-4">
                  No templates match &ldquo;{searchTerm}&rdquo;.
                </p>
              )}

              {templates.length === 0 && (
                <p className="text-center text-xs text-gray-500 py-2">
                  No saved audit templates yet. Save any configured audit workspace as a template to reuse it here.
                </p>
              )}
            </>
          )}
        </div>

        <div className="p-4 bg-gray-50 border-t border-gray-100 flex justify-end">
          <button
            type="button"
            disabled={isCreating}
            onClick={onClose}
            className="px-4 py-2 text-gray-600 font-bold hover:bg-gray-100 rounded-lg transition-colors disabled:opacity-50"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};

export default AuditTemplatePickerModal;
