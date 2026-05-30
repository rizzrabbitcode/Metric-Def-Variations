import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Plus, X } from 'lucide-react';
import { AGGREGATIONS, TIME_GRAINS, FILTER_OPERATORS } from './metricTypes';

export default function MetricMetadataSection({ metric, columns, onUpdate }) {
  const [expanded, setExpanded] = useState(false);

  const addFilter = () => {
    const field = columns[0]?.name || '';
    onUpdate({
      filters: [...(metric.filters || []), { field, operator: '=', value: '' }],
    });
  };

  const updateFilter = (index, patch) => {
    const filters = [...(metric.filters || [])];
    filters[index] = { ...filters[index], ...patch };
    onUpdate({ filters });
  };

  const removeFilter = (index) => {
    onUpdate({ filters: (metric.filters || []).filter((_, i) => i !== index) });
  };

  return (
    <div className="border-t border-gray-100 pt-2">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex items-center gap-1 text-[11px] font-semibold text-gray-500 uppercase tracking-wide mb-2"
      >
        {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        Metadata
      </button>

      {expanded && (
        <div className="grid grid-cols-2 gap-3 mb-3">
          <div>
            <label className="text-[11px] text-gray-500 block mb-1">Aggregation</label>
            <select
              value={metric.aggregation || 'custom'}
              onChange={(e) => onUpdate({ aggregation: e.target.value })}
              className="w-full text-xs border border-gray-200 rounded-md px-2 py-1.5 bg-white"
            >
              {AGGREGATIONS.map((a) => (
                <option key={a.value} value={a.value}>{a.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[11px] text-gray-500 block mb-1">Time Grain</label>
            <select
              value={metric.time_grain || ''}
              onChange={(e) => onUpdate({ time_grain: e.target.value || null })}
              className="w-full text-xs border border-gray-200 rounded-md px-2 py-1.5 bg-white"
            >
              {TIME_GRAINS.map((g) => (
                <option key={g.label} value={g.value || ''}>{g.label}</option>
              ))}
            </select>
          </div>
        </div>
      )}

      {expanded && (
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] text-gray-500 font-medium">Filters</span>
            <button
              type="button"
              onClick={addFilter}
              className="flex items-center gap-1 text-[11px] text-blue-600 hover:text-blue-700"
            >
              <Plus size={12} /> Add filter
            </button>
          </div>
          {(metric.filters || []).length === 0 ? (
            <p className="text-[11px] text-gray-400 italic">No filters applied</p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {(metric.filters || []).map((f, i) => (
                <div key={i} className="flex items-center gap-1.5">
                  <select
                    value={f.field}
                    onChange={(e) => updateFilter(i, { field: e.target.value })}
                    className="flex-1 text-xs border border-gray-200 rounded px-1.5 py-1"
                  >
                    {columns.map((c) => (
                      <option key={c.name} value={c.name}>{c.name}</option>
                    ))}
                  </select>
                  <select
                    value={f.operator}
                    onChange={(e) => updateFilter(i, { operator: e.target.value })}
                    className="text-xs border border-gray-200 rounded px-1.5 py-1"
                  >
                    {FILTER_OPERATORS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                  <input
                    value={f.value}
                    onChange={(e) => updateFilter(i, { value: e.target.value })}
                    placeholder="Value"
                    className="flex-1 text-xs border border-gray-200 rounded px-1.5 py-1"
                  />
                  <button type="button" onClick={() => removeFilter(i)} className="text-gray-400 hover:text-red-500">
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
