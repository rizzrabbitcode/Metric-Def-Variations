import React, { useState } from 'react';
import { Search, ChevronDown, ChevronRight, Database, Info } from 'lucide-react';
import { classifyColumns } from './metricTypes';
import FieldHoverCard from './FieldHoverCard';

function Section({ title, items, defaultOpen = true, onInsert, sourceTable, search }) {
  const [open, setOpen] = useState(defaultOpen);

  const filtered = items.filter((item) =>
    !search || item.name.toLowerCase().includes(search.toLowerCase())
  );

  if (filtered.length === 0) return null;

  return (
    <div className="mb-3">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1 w-full text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-1.5"
      >
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        {title}
        <span className="text-gray-400 font-normal normal-case">({filtered.length})</span>
      </button>
      {open && (
        <div className="flex flex-col gap-0.5">
          {filtered.map((item) => (
            <FieldRow
              key={item.id || item.name}
              item={item}
              sourceTable={sourceTable}
              onInsert={onInsert}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function FieldRow({ item, sourceTable, onInsert }) {
  const [hover, setHover] = useState(false);

  const handleDragStart = (e) => {
    e.dataTransfer.setData('text/plain', item.name);
    e.dataTransfer.effectAllowed = 'copy';
  };

  return (
    <div
      className="relative"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <button
        type="button"
        draggable
        onDragStart={handleDragStart}
        onClick={() => onInsert(item.name)}
        className="w-full text-left flex items-center gap-2 px-2 py-1.5 rounded-md text-xs text-gray-700 hover:bg-blue-50 hover:text-blue-700 transition-colors group"
      >
        <Database size={11} className="text-gray-400 group-hover:text-blue-500 flex-shrink-0" />
        <span className="truncate font-mono">{item.name}</span>
        <Info size={10} className="ml-auto text-gray-300 opacity-0 group-hover:opacity-100" />
      </button>
      {hover && (
        <FieldHoverCard
          name={item.name}
          type={item.type || item.col_type}
          description={item.description}
          sourceTable={sourceTable}
        />
      )}
    </div>
  );
}

function MetricRow({ metric, onInsert }) {
  return (
    <button
      type="button"
      onClick={() => onInsert(metric.expression, false)}
      className="w-full text-left px-2 py-1.5 rounded-md text-xs hover:bg-purple-50 transition-colors"
    >
      <span className="font-medium text-gray-800 block truncate">{metric.name}</span>
      <span className="font-mono text-[10px] text-gray-500 truncate block">{metric.expression}</span>
    </button>
  );
}

export default function DatasetExplorer({
  columns = [],
  metrics = [],
  excludeMetricId,
  sourceTable,
  onInsertField,
}) {
  const [search, setSearch] = useState('');
  const { measures, dimensions, dates } = classifyColumns(columns);

  const existingMetrics = metrics.filter((m) => m.id !== excludeMetricId && m.expression);

  return (
    <div className="h-full flex flex-col bg-white border-l border-gray-200">
      <div className="p-3 border-b border-gray-100">
        <h3 className="text-xs font-bold text-gray-900 mb-2">Dataset Explorer</h3>
        <div className="relative">
          <Search size={13} className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search fields…"
            className="w-full pl-7 pr-2 py-1.5 text-xs border border-gray-200 rounded-md outline-none focus:border-blue-400"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3">
        <Section
          title="Measures"
          items={measures}
          search={search}
          sourceTable={sourceTable}
          onInsert={onInsertField}
        />
        <Section
          title="Dimensions"
          items={dimensions}
          search={search}
          sourceTable={sourceTable}
          onInsert={onInsertField}
        />
        <Section
          title="Date Fields"
          items={dates}
          search={search}
          sourceTable={sourceTable}
          onInsert={onInsertField}
        />
        {existingMetrics.length > 0 && (
          <div className="mb-3">
            <p className="text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-1.5">
              Existing Metrics
            </p>
            <div className="flex flex-col gap-0.5">
              {existingMetrics
                .filter((m) => !search || m.name.toLowerCase().includes(search.toLowerCase()))
                .map((m) => (
                  <MetricRow
                    key={m.id}
                    metric={m}
                    onInsert={(expr) => onInsertField(expr, false)}
                  />
                ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
