import React, { useState } from 'react';
import ReactECharts from 'echarts-for-react';
import { ChevronDown, ChevronRight, Loader2 } from 'lucide-react';
import { classifyColumns } from './metricTypes';

export default function MetricPreviewSection({
  preview,
  loading,
  error,
  columns,
  breakdownDimension,
  onBreakdownChange,
}) {
  const [expanded, setExpanded] = useState(false);
  const { dimensions } = classifyColumns(columns);

  if (!preview && !loading && !error) return null;

  const sparkOption = preview?.trend?.length
    ? {
        grid: { left: 0, right: 0, top: 4, bottom: 4 },
        xAxis: { type: 'category', show: false, data: preview.trend.map((t) => t.period) },
        yAxis: { type: 'value', show: false },
        series: [{
          type: 'line',
          data: preview.trend.map((t) => t.value),
          smooth: true,
          symbol: 'none',
          lineStyle: { color: '#2563EB', width: 2 },
          areaStyle: { color: 'rgba(37,99,235,0.08)' },
        }],
      }
    : null;

  return (
    <div className="border-t border-gray-100 pt-2 mt-2">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex items-center gap-1 text-[11px] font-semibold text-gray-500 uppercase tracking-wide mb-2"
      >
        {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        Preview
        {loading && <Loader2 size={11} className="animate-spin ml-1" />}
      </button>

      {expanded && (
        <div className="space-y-3">
          {error && (
            <p className="text-[11px] text-amber-600">{error}</p>
          )}

          {preview && (
            <>
              <div className="flex items-end gap-3">
                <div>
                  <p className="text-[10px] text-gray-400 uppercase tracking-wide">Sample Value</p>
                  <p className="text-xl font-bold text-gray-900">{preview.formatted_value}</p>
                </div>
                {sparkOption && (
                  <div className="flex-1 h-10">
                    <ReactECharts option={sparkOption} style={{ height: 40, width: '100%' }} opts={{ renderer: 'svg' }} />
                  </div>
                )}
              </div>

              {preview.breakdown?.length > 0 && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <p className="text-[10px] text-gray-400 uppercase tracking-wide">Breakdown</p>
                    {dimensions.length > 0 && (
                      <select
                        value={breakdownDimension || dimensions[0]?.name || ''}
                        onChange={(e) => onBreakdownChange?.(e.target.value)}
                        className="text-[10px] border border-gray-200 rounded px-1 py-0.5"
                      >
                        {dimensions.map((d) => (
                          <option key={d.name} value={d.name}>{d.name}</option>
                        ))}
                      </select>
                    )}
                  </div>
                  <div className="space-y-1">
                    {preview.breakdown.map((b) => (
                      <div key={b.label} className="flex items-center justify-between text-[11px]">
                        <span className="text-gray-600 truncate">{b.label}</span>
                        <span className="font-medium text-gray-900">{b.value?.toLocaleString?.() ?? b.value}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {preview.underlying_rows?.length > 0 && (
                <div>
                  <p className="text-[10px] text-gray-400 uppercase tracking-wide mb-1">Underlying Records</p>
                  <div className="overflow-x-auto max-h-32 border border-gray-100 rounded-md">
                    <table className="w-full text-[10px]">
                      <thead>
                        <tr className="bg-gray-50">
                          {Object.keys(preview.underlying_rows[0]).slice(0, 5).map((k) => (
                            <th key={k} className="text-left px-2 py-1 text-gray-500 font-medium">{k}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {preview.underlying_rows.slice(0, 5).map((row, i) => (
                          <tr key={i} className="border-t border-gray-50">
                            {Object.keys(preview.underlying_rows[0]).slice(0, 5).map((k) => (
                              <td key={k} className="px-2 py-1 text-gray-700 truncate max-w-[80px]">
                                {String(row[k] ?? '')}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
