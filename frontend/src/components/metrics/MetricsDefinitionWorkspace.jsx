import React, { useCallback, useRef, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { useConfig } from '../../contexts/ConfigContext';
import { useMetricDraft } from './useMetricDraft';
import MetricsActionBar from './MetricsActionBar';
import InlineAiPrompt from './InlineAiPrompt';
import MetricDefinitionCard from './MetricDefinitionCard';
import DatasetExplorer from './DatasetExplorer';

const API = process.env.REACT_APP_API_URL || 'http://localhost:8000';

export default function MetricsDefinitionWorkspace({
  schemaId,
  datasetId,
  columns = [],
  sourceTable = '',
}) {
  const { apiKey, gemmaModel, updateTokenUsage } = useConfig();
  const [aiPromptOpen, setAiPromptOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [regeneratingId, setRegeneratingId] = useState(null);
  const [toast, setToast] = useState('');
  const editorRegistry = useRef({});
  const activeEditorId = useRef(null);

  const {
    metrics,
    loading,
    isDirty,
    collapsed,
    dismissedDuplicates,
    addMetric,
    addMetrics,
    updateMetric,
    deleteMetric,
    duplicateMetric,
    acceptMetric,
    reorderMetrics,
    toggleCollapse,
    dismissDuplicate,
    markSaved,
    registerEditor,
    insertField,
  } = useMetricDraft(schemaId);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3000);
  };

  const handleRegisterEditor = useCallback((id, api) => {
    editorRegistry.current[id] = api;
    registerEditor(api);
  }, [registerEditor]);

  const handleFocus = useCallback((id) => {
    activeEditorId.current = id;
    const api = editorRegistry.current[id];
    if (api) registerEditor(api);
  }, [registerEditor]);

  const handleInsertField = useCallback((fieldName, asAggregate = true) => {
    const activeId = activeEditorId.current;
    const api = activeId ? editorRegistry.current[activeId] : null;
    const text = asAggregate ? `SUM(${fieldName})` : fieldName;
    if (api?.insertText) {
      api.insertText(text);
    } else {
      insertField(fieldName, asAggregate);
    }
  }, [insertField]);

  const handleAutoGenerateSubmit = async (description) => {
    if (!schemaId) return;
    setGenerating(true);
    try {
      const res = await fetch(`${API}/schemas/${schemaId}/metrics/auto-generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_key: apiKey,
          gemma_model: gemmaModel,
          description,
        }),
      });
      const data = await res.json();
      if (res.ok && data.metrics?.length) {
        addMetrics(data.metrics);
        showToast(`Generated ${data.metrics.length} metric${data.metrics.length > 1 ? 's' : ''}`);
        if (data.token_usage) updateTokenUsage(data.token_usage);
        setAiPromptOpen(false);
      } else {
        showToast(data.detail || 'Generation failed');
      }
    } catch (e) {
      showToast(e.message);
    } finally {
      setGenerating(false);
    }
  };

  const handleRegenerate = async (metric) => {
    if (!schemaId) return;
    setRegeneratingId(metric.id);
    try {
      const res = await fetch(`${API}/schemas/${schemaId}/metrics/auto-generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_key: apiKey,
          gemma_model: gemmaModel,
          description: metric.description || metric.name,
          regenerate: true,
          current_name: metric.name,
          current_expression: metric.expression,
        }),
      });
      const data = await res.json();
      if (res.ok && data.metrics?.[0]) {
        const regen = data.metrics[0];
        updateMetric(metric.id, {
          name: regen.name,
          expression: regen.expression,
          description: regen.description,
          format: regen.format,
          aggregation: regen.aggregation,
          time_grain: regen.time_grain,
          filters: regen.filters || [],
          accepted: false,
        });
        showToast('Metric regenerated');
        if (data.token_usage) updateTokenUsage(data.token_usage);
      } else {
        showToast(data.detail || 'Regenerate failed');
      }
    } catch (e) {
      showToast(e.message);
    } finally {
      setRegeneratingId(null);
    }
  };

  const handleSave = async () => {
    if (!schemaId) return;
    setSaving(true);
    setSaved(false);
    try {
      const payload = metrics.map((m, i) => {
        const { isNew, ...rest } = m;
        return { ...rest, sort_order: i, accepted: true };
      });
      const res = await fetch(`${API}/schemas/${schemaId}/metrics`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ metrics: payload }),
      });
      if (res.ok) {
        const data = await res.json();
        markSaved(data.metrics || payload);
        setSaved(true);
        showToast('Metrics saved');
        setTimeout(() => setSaved(false), 2000);
      } else {
        const d = await res.json();
        showToast(d.detail || 'Save failed');
      }
    } catch (e) {
      showToast(e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleReuseMetric = (similar, targetId) => {
    updateMetric(targetId, {
      name: similar.name,
      expression: similar.expression,
      accepted: true,
    });
    dismissDuplicate(targetId);
  };

  const handleDragOver = (e) => e.preventDefault();

  const handleDrop = (e, targetIndex) => {
    e.preventDefault();
    const draggedId = e.dataTransfer.getData('metric-id');
    const fromIndex = metrics.findIndex((m) => m.id === draggedId);
    if (fromIndex >= 0 && fromIndex !== targetIndex) {
      reorderMetrics(fromIndex, targetIndex);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64 text-sm text-gray-500">
        Loading metrics…
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0 bg-slate-50">
      <div className="flex-shrink-0 px-6 py-4 space-y-3 border-b border-gray-200 bg-white">
        <MetricsActionBar
          onAutoGenerate={() => setAiPromptOpen((v) => !v)}
          onAddMetric={() => addMetric()}
          onSave={handleSave}
          saving={saving}
          saved={saved}
          isDirty={isDirty}
          dirtyCount={metrics.length}
          aiPromptOpen={aiPromptOpen}
        />
        <InlineAiPrompt
          open={aiPromptOpen}
          onClose={() => setAiPromptOpen(false)}
          onSubmit={handleAutoGenerateSubmit}
          generating={generating}
        />
      </div>

      {!datasetId && (
        <div className="mx-6 mt-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
          <AlertCircle size={15} className="text-amber-600 mt-0.5 flex-shrink-0" />
          <p className="text-xs text-amber-800">
            Connect this dataset to a session to enable live validation and preview.
            Validation still works using schema column metadata.
          </p>
        </div>
      )}

      <div className="flex flex-1 min-h-0 overflow-hidden">
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-3">
          {metrics.length === 0 ? (
            <div className="text-center py-16">
              <p className="text-sm text-gray-500 mb-1">No metrics defined yet</p>
              <p className="text-xs text-gray-400">
                Click <strong>Auto Generate</strong> or <strong>Add Metric</strong> to get started
              </p>
            </div>
          ) : (
            metrics.map((metric, index) => (
              <div
                key={metric.id}
                onDragOver={handleDragOver}
                onDrop={(e) => handleDrop(e, index)}
              >
                <MetricDefinitionCard
                  metric={metric}
                  schemaId={schemaId}
                  datasetId={datasetId}
                  columns={columns}
                  allMetrics={metrics}
                  collapsed={!!collapsed[metric.id]}
                  dismissedDuplicate={!!dismissedDuplicates[metric.id]}
                  onToggleCollapse={() => toggleCollapse(metric.id)}
                  onUpdate={(patch) => updateMetric(metric.id, patch)}
                  onDelete={() => deleteMetric(metric.id)}
                  onDuplicate={() => duplicateMetric(metric.id)}
                  onAccept={() => acceptMetric(metric.id)}
                  onRegenerate={() => handleRegenerate(metric)}
                  onDismissDuplicate={dismissDuplicate}
                  onReuseMetric={(similar) => handleReuseMetric(similar, metric.id)}
                  onRegisterEditor={handleRegisterEditor}
                  onFocus={handleFocus}
                  isRegenerating={regeneratingId === metric.id}
                  sourceTable={sourceTable}
                  dragHandleProps={{
                    onDragStart: (e) => {
                      e.stopPropagation();
                      e.dataTransfer.setData('metric-id', metric.id);
                    },
                  }}
                />
              </div>
            ))
          )}
        </div>

        <div className="w-80 flex-shrink-0 hidden md:block">
          <DatasetExplorer
            columns={columns}
            metrics={metrics}
            sourceTable={sourceTable}
            onInsertField={handleInsertField}
          />
        </div>
      </div>

      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2 bg-gray-900 text-white text-sm rounded-lg shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
