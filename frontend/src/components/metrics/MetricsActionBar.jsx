import React from 'react';
import { Sparkles, Plus, Save, Loader2 } from 'lucide-react';
import { Button } from '../ui/button';

export default function MetricsActionBar({
  onAutoGenerate,
  onAddMetric,
  onSave,
  saving,
  saved,
  isDirty,
  dirtyCount,
  aiPromptOpen,
}) {
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <div className="flex-1 min-w-0">
        <h2 className="text-base font-bold text-gray-900">Metrics Definition</h2>
        <p className="text-xs text-gray-500">Define reusable business metrics with AI or manual formulas</p>
      </div>

      <Button
        size="sm"
        onClick={onAutoGenerate}
        className={`h-9 gap-1.5 ${aiPromptOpen ? 'bg-indigo-700' : 'bg-indigo-600 hover:bg-indigo-700'}`}
      >
        <Sparkles size={14} />
        Auto Generate
      </Button>

      <Button size="sm" variant="outline" onClick={onAddMetric} className="h-9 gap-1.5 border-gray-300">
        <Plus size={14} />
        Add Metric
      </Button>

      {(isDirty || dirtyCount > 0) && (
        <Button
          size="sm"
          variant="outline"
          onClick={onSave}
          disabled={saving}
          className={`h-9 gap-1.5 ${saved ? 'border-green-500 text-green-600' : 'border-green-600 text-green-700'}`}
        >
          {saving ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <Save size={14} />
          )}
          {saving ? 'Saving…' : saved ? 'Saved' : 'Save All'}
        </Button>
      )}

      {isDirty && !saving && (
        <span className="text-[11px] text-amber-600 font-medium">Unsaved changes</span>
      )}
    </div>
  );
}
