import React, { useState, useCallback } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import ColumnTypeSelect from './ColumnTypeSelect';

/**
 * Editable table summary + column descriptions (same pattern as SchemaNodeDetail).
 * Controlled: parent owns `analysis` and updates via onChange.
 *
 * Each column in analysis.columns[] may carry a `col_type: "dimension" | "measure"` field
 * set by the parent (DataWorkflowPanel stamps it from the dataset's dims/measures arrays).
 * When the user changes the dropdown, col_type is updated inside the analysis object and
 * propagated back up through onChange — no new props needed.
 */
export default function WorkflowMetadataEditor({ analysis, onChange, className = '' }) {
  const [colsExpanded, setColsExpanded] = useState(true);

  const updateSummary = useCallback(
    (v) => {
      if (!analysis || !onChange) return;
      onChange({ ...analysis, dataset_summary: v });
    },
    [analysis, onChange]
  );

  const updateColDesc = useCallback(
    (colName, desc) => {
      if (!analysis || !onChange) return;
      const columns = (analysis.columns || []).map((c) =>
        c.name === colName ? { ...c, description: desc } : c
      );
      onChange({ ...analysis, columns });
    },
    [analysis, onChange]
  );

  const updateColType = useCallback(
    (colName, type) => {
      if (!analysis || !onChange) return;
      const columns = (analysis.columns || []).map((c) =>
        c.name === colName ? { ...c, col_type: type } : c
      );
      onChange({ ...analysis, columns });
    },
    [analysis, onChange]
  );

  if (!analysis) return null;

  const columns = analysis.columns || [];

  return (
    <div className={`space-y-4 ${className}`}>
      <div>
        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Table description</p>
        <textarea
          value={analysis.dataset_summary || ''}
          onChange={(e) => updateSummary(e.target.value)}
          rows={4}
          placeholder="Describe what this dataset represents…"
          className="w-full text-sm text-gray-800 border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent resize-y min-h-[88px] bg-white"
        />
      </div>

      {columns.length > 0 && (
        <div>
          <button
            type="button"
            onClick={() => setColsExpanded((v) => !v)}
            className="flex items-center justify-between w-full text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2"
          >
            <span>Column descriptions ({columns.length})</span>
            {colsExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
          {colsExpanded && (
            <div className="space-y-3 border border-gray-100 rounded-lg p-3 bg-gray-50/50 max-h-72 overflow-y-auto">
              {columns.map((col) => (
                <div key={col.name} className="flex gap-3 items-start border-b border-gray-100 last:border-0 pb-3 last:pb-0">
                  <div className="w-32 shrink-0">
                    <p className="text-xs font-mono font-semibold text-gray-800 truncate" title={col.name}>
                      {col.name}
                    </p>
                    <p className="text-[10px] font-mono text-gray-400">{col.dtype || ''}</p>
                  </div>
                  <div className="flex-1 min-w-0">
                    <input
                      type="text"
                      value={col.description ?? ''}
                      onChange={(e) => updateColDesc(col.name, e.target.value)}
                      placeholder="Add description…"
                      className="w-full text-xs text-gray-800 border border-gray-200 rounded-md px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-indigo-500 bg-white"
                    />
                    {Array.isArray(col.sample_values) && col.sample_values.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {col.sample_values.slice(0, 3).map((v, i) => (
                          <span
                            key={i}
                            className="text-[10px] text-gray-500 bg-gray-100 rounded px-1.5 py-0.5 font-mono"
                          >
                            {String(v)}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  {col.col_type !== undefined && (
                    <ColumnTypeSelect
                      value={col.col_type}
                      original={col.col_type_original}
                      onChange={(type) => updateColType(col.name, type)}
                    />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
