import React from 'react';

/**
 * Tiny controlled dropdown for toggling a column's classification between
 * "dimension" (categorical) and "measure" (numeric/aggregate).
 *
 * Props:
 *   value       — "dimension" | "measure"
 *   original    — the auto-classified value; when value !== original a dot indicator appears
 *   onChange    — (newValue: "dimension" | "measure") => void
 *   disabled    — optional bool
 *   useInlineStyles — when true, uses inline style objects instead of Tailwind
 *                     (for SchemaNodeDetail which avoids Tailwind)
 */
export default function ColumnTypeSelect({ value, original, onChange, disabled = false, useInlineStyles = false }) {
  const isEdited = original !== undefined && value !== original;

  if (useInlineStyles) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0, width: 124 }}>
        {isEdited && (
          <span
            title="Changed from auto-classification"
            style={{
              width: 6,
              height: 6,
              borderRadius: '50%',
              background: '#6366F1',
              flexShrink: 0,
            }}
          />
        )}
        <select
          value={value}
          onChange={e => onChange(e.target.value)}
          disabled={disabled}
          style={{
            flex: 1,
            fontSize: 11,
            fontFamily: 'monospace',
            padding: '3px 6px',
            border: isEdited ? '1px solid #6366F1' : '1px solid #E5E7EB',
            borderRadius: 5,
            background: '#F9FAFB',
            color: '#374151',
            cursor: disabled ? 'not-allowed' : 'pointer',
            outline: 'none',
          }}
        >
          <option value="dimension">Dimension</option>
          <option value="measure">Measure</option>
        </select>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1 shrink-0 w-28">
      {isEdited && (
        <span
          title="Changed from auto-classification"
          className="w-1.5 h-1.5 rounded-full bg-indigo-500 shrink-0"
        />
      )}
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        disabled={disabled}
        className={[
          'flex-1 text-[11px] font-mono py-1 px-1.5 rounded-md bg-gray-50 text-gray-700 outline-none cursor-pointer',
          'transition-colors',
          isEdited
            ? 'border border-indigo-400 focus:border-indigo-500'
            : 'border border-gray-200 focus:border-gray-300',
          disabled ? 'opacity-50 cursor-not-allowed' : '',
        ].join(' ')}
      >
        <option value="dimension">Dimension</option>
        <option value="measure">Measure</option>
      </select>
    </div>
  );
}
