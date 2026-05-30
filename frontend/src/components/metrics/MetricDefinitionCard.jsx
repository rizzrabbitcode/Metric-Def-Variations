import React, { useCallback, useMemo, useState } from 'react';
import { Card, CardContent } from '../ui/card';
import { Button } from '../ui/button';
import MetricCardHeader from './MetricCardHeader';
import FormulaEditor from './FormulaEditor';
import MetricMetadataSection from './MetricMetadataSection';
import MetricValidationSection from './MetricValidationSection';
import MetricPreviewSection from './MetricPreviewSection';
import AiSuggestionBanner from './AiSuggestionBanner';
import DuplicateMetricBanner from './DuplicateMetricBanner';
import { useMetricValidation, useSimilarMetrics } from './useMetricValidation';
import { useMetricPreview } from './useMetricPreview';
import { classifyColumns } from './metricTypes';

export default function MetricDefinitionCard({
  metric,
  schemaId,
  datasetId,
  columns,
  allMetrics,
  collapsed,
  dismissedDuplicate,
  onToggleCollapse,
  onUpdate,
  onDelete,
  onDuplicate,
  onAccept,
  onRegenerate,
  onDismissDuplicate,
  onReuseMetric,
  onRegisterEditor,
  onFocus,
  dragHandleProps,
  isRegenerating,
  sourceTable,
}) {
  const [breakdownDimension, setBreakdownDimension] = useState(null);
  const [dismissedSuggestions, setDismissedSuggestions] = useState(false);

  const columnNames = useMemo(() => columns.map((c) => c.name), [columns]);
  const otherMetrics = useMemo(
    () => allMetrics.filter((m) => m.id !== metric.id),
    [allMetrics, metric.id]
  );

  const { valid, errors, warnings, suggestions, validating } = useMetricValidation({
    schemaId,
    datasetId,
    expression: metric.expression,
    existingMetrics: otherMetrics,
  });

  const similar = useSimilarMetrics({
    schemaId,
    name: metric.name,
    expression: metric.expression,
    enabled: !dismissedDuplicate && (metric.isNew || !metric.accepted),
  });

  const status = useMemo(() => {
    if (errors.length) return 'error';
    if (warnings.length) return 'warning';
    if (valid && metric.expression?.trim()) return 'valid';
    return 'draft';
  }, [errors, warnings, valid, metric.expression]);

  const { dimensions } = classifyColumns(columns);
  const effectiveBreakdown = breakdownDimension || dimensions[0]?.name;

  const { preview, loading: previewLoading, error: previewError } = useMetricPreview({
    schemaId,
    datasetId,
    expression: metric.expression,
    filters: metric.filters,
    timeGrain: metric.time_grain,
    breakdownDimension: effectiveBreakdown,
    format: metric.format,
    enabled: valid && !!metric.expression?.trim(),
  });

  const handleEditorRegister = useCallback(
    (api) => {
      onRegisterEditor(metric.id, api);
    },
    [metric.id, onRegisterEditor]
  );

  const isPending = metric.source === 'ai' && !metric.accepted;

  return (
    <Card
      className={`transition-shadow ${isPending ? 'border-l-4 border-l-indigo-500' : ''}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('metric-id', metric.id);
        dragHandleProps?.onDragStart?.(e);
      }}
    >
      <CardContent className="p-4 space-y-2">
        <MetricCardHeader
          metric={metric}
          status={status}
          collapsed={collapsed}
          onToggleCollapse={onToggleCollapse}
          onUpdate={onUpdate}
          onDelete={onDelete}
          onDuplicate={onDuplicate}
          onAccept={onAccept}
          onRegenerate={onRegenerate}
          dragHandleProps={dragHandleProps}
          isRegenerating={isRegenerating}
        />

        {!collapsed && (
          <>
            {!dismissedDuplicate && similar.length > 0 && (
              <DuplicateMetricBanner
                similar={similar}
                onReuse={(m) => onReuseMetric(m)}
                onContinue={() => onDismissDuplicate(metric.id)}
              />
            )}

            <div>
              <label className="text-[11px] font-medium text-gray-500 mb-1 block">Formula</label>
              <FormulaEditor
                value={metric.expression}
                onChange={(expr) => onUpdate({ expression: expr, status })}
                columnNames={columnNames}
                errors={errors}
                onFocus={() => onFocus(metric.id)}
                onRegister={handleEditorRegister}
              />
            </div>

            <MetricValidationSection
              errors={errors}
              warnings={warnings}
              validating={validating}
            />

            {!dismissedSuggestions && suggestions.length > 0 && (
              <AiSuggestionBanner
                suggestions={suggestions}
                onApply={(fix) => {
                  onUpdate({ expression: fix });
                  setDismissedSuggestions(true);
                }}
                onDismiss={() => setDismissedSuggestions(true)}
              />
            )}

            <input
              value={metric.description}
              onChange={(e) => onUpdate({ description: e.target.value })}
              placeholder="Description (optional)"
              className="w-full text-xs text-gray-500 border-none border-b border-dashed border-gray-200 outline-none bg-transparent py-1"
            />

            <MetricMetadataSection
              metric={metric}
              columns={columns}
              onUpdate={onUpdate}
            />

            <MetricPreviewSection
              preview={preview}
              loading={previewLoading}
              error={previewError}
              columns={columns}
              breakdownDimension={effectiveBreakdown}
              onBreakdownChange={setBreakdownDimension}
            />

            {isPending && (
              <div className="flex items-center gap-2 pt-2 border-t border-gray-100">
                <Button size="sm" className="h-7 text-xs bg-indigo-600" onClick={onAccept}>
                  Accept Metric
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  disabled={isRegenerating}
                  onClick={onRegenerate}
                >
                  {isRegenerating ? 'Regenerating…' : 'Regenerate'}
                </Button>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
