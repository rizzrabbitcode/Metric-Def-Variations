import React, { useState, useEffect, useMemo } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';

const API = process.env.REACT_APP_API_URL || 'http://localhost:8000';

function badgeClasses(badge) {
  if (badge === 'danger') return 'bg-red-50 text-red-800 border-red-200';
  if (badge === 'info') return 'bg-blue-50 text-blue-800 border-blue-200';
  return 'bg-amber-50 text-amber-900 border-amber-200';
}

function affectedColumnCount(cat) {
  const n = (cat.affected_column_names?.length || 0) + (cat.affected_column_names_overflow || 0);
  if (n > 0) return n;
  if (cat.affected_rows != null) return null;
  if (cat.affected_columns != null) return cat.affected_columns;
  if (cat.affected_cells != null) return null;
  return null;
}

/**
 * Fix categories with optional controlled selection, horizontal cards, and hidden actions (for toolbar above).
 */
export default function DataQualityFixPanel({
  quality,
  disabled,
  cleaning,
  onApply,
  onSkip,
  showToast,
  showBanner = true,
  showIntroHint = false,
  horizontalCards = false,
  hideActions = false,
  selected: selectedProp,
  onSelectedChange,
}) {
  const categories = quality?.fix_categories || [];
  const score = quality?.quality_score;
  const [showColsFor, setShowColsFor] = useState({});
  const isControlled = selectedProp !== undefined && typeof onSelectedChange === 'function';

  const initialSelected = useMemo(() => {
    const m = {};
    categories.forEach((c) => {
      m[c.id] = c.default_selected !== false;
    });
    return m;
  }, [categories]);

  const [internalSelected, setInternalSelected] = useState(initialSelected);
  const selected = isControlled ? selectedProp : internalSelected;
  const setSelected = isControlled ? onSelectedChange : setInternalSelected;

  useEffect(() => {
    if (!isControlled) {
      setInternalSelected(initialSelected);
    }
  }, [initialSelected, isControlled, quality?.rows, quality?.quality_score, quality?.duplicate_rows]);

  useEffect(() => {
    setShowColsFor({});
  }, [categories.map((c) => c.id).join('|')]);

  const toggle = (id) => {
    setSelected((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleApplyWrapped = async () => {
    const fixes = categories.filter((c) => selected[c.id]).map((c) => c.id);
    if (fixes.length === 0) {
      showToast?.('Select at least one fix to apply.', 'error');
      return;
    }
    await onApply({ fixes, drop_duplicates: fixes.includes('dedupe') });
  };

  if (!quality || categories.length === 0) return null;

  const cardList = (
    <div className={horizontalCards ? 'flex flex-wrap gap-3' : 'space-y-3'}>
      {categories.map((cat) => {
        const aff = affectedColumnCount(cat);
        return (
          <div
            key={cat.id}
            className={`rounded-xl border border-gray-200 bg-white px-3 py-3 space-y-2 shadow-sm ${
              horizontalCards ? 'min-w-[200px] flex-1 max-w-[320px]' : ''
            }`}
            title={cat.description}
          >
            <label className="flex gap-3 cursor-pointer items-start">
              <input
                type="checkbox"
                className="mt-1 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 shrink-0"
                checked={!!selected[cat.id]}
                onChange={() => toggle(cat.id)}
                disabled={disabled || cleaning}
                aria-describedby={`dq-desc-${cat.id}`}
              />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded border ${badgeClasses(cat.badge)}`}
                  >
                    {cat.label}
                  </span>
                </div>
                {aff != null && (
                  <p className="text-xs text-gray-600">Affects {aff} column{aff === 1 ? '' : 's'}</p>
                )}
                {cat.id === 'dedupe' && cat.duplicate_rows != null && (
                  <p className="text-xs text-gray-600">
                    {Number(cat.duplicate_rows).toLocaleString()} duplicate rows (sample)
                  </p>
                )}
                {cat.affected_cells != null && aff == null && cat.id !== 'dedupe' && (
                  <p className="text-xs text-gray-600">{Number(cat.affected_cells).toLocaleString()} cells</p>
                )}
                <p className="text-xs text-gray-800 leading-snug">
                  <span className="text-gray-500">Fix: </span>
                  {cat.checkbox_label || 'Apply suggested change'}
                </p>
              </div>
            </label>
            <p className="text-xs text-gray-700 sr-only" id={`dq-desc-${cat.id}`}>
              {cat.description}
            </p>
            {!horizontalCards && Array.isArray(cat.affected_column_names) && cat.affected_column_names.length > 0 && (
              <div className="pl-7">
                <button
                  type="button"
                  onClick={() => setShowColsFor((prev) => ({ ...prev, [cat.id]: !prev[cat.id] }))}
                  className="text-[11px] font-medium text-indigo-600 hover:text-indigo-800"
                >
                  {showColsFor[cat.id] ? 'Hide' : 'View'} affected columns (
                  {(cat.affected_column_names?.length || 0) + (cat.affected_column_names_overflow || 0)})
                </button>
                {showColsFor[cat.id] && (
                  <p className="text-[11px] text-gray-600 font-mono leading-relaxed break-words mt-1">
                    {cat.affected_column_names.join(', ')}
                    {(cat.affected_column_names_overflow || 0) > 0
                      ? ` (+${cat.affected_column_names_overflow} more)`
                      : ''}
                  </p>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <div className={horizontalCards ? 'space-y-3' : 'mt-3 space-y-3 border-t border-amber-100 pt-3'}>
      {showBanner && (
        <div
          className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5"
          role="status"
        >
          <AlertTriangle size={16} className="text-amber-700 shrink-0" />
          <span className="text-sm font-semibold text-amber-900">Data quality issues found</span>
          {score != null && (
            <span
              className="ml-auto text-xs font-bold px-2.5 py-1 rounded-full border border-orange-200 bg-orange-50 text-orange-800"
              title="Higher is better (0–100)"
            >
              Score: {Number(score).toFixed(1)}%
            </span>
          )}
        </div>
      )}

      {showIntroHint && !horizontalCards && (
        <p className="text-xs text-gray-500 leading-snug">
          We can fix common problems in one click. Uncheck anything you do not want changed.
        </p>
      )}

      {horizontalCards ? (
        <div>
          <p className="text-xs font-semibold text-gray-700 mb-2">Major problems</p>
          {cardList}
        </div>
      ) : (
        cardList
      )}

      {!hideActions && (
        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            onClick={handleApplyWrapped}
            disabled={disabled || cleaning}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {cleaning ? <Loader2 size={14} className="animate-spin" /> : null}
            Apply selected fixes
          </button>
          <button
            type="button"
            onClick={() => onSkip?.()}
            title="No changes applied — continue when ready."
            className="px-4 py-2 rounded-lg text-sm font-medium border border-gray-300 text-gray-700 bg-white hover:bg-gray-50"
          >
            Skip
          </button>
        </div>
      )}
    </div>
  );
}

export async function postDatasetClean(datasetId, { fixes, drop_duplicates }) {
  const res = await fetch(`${API}/datasets/${datasetId}/clean`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fixes, drop_duplicates: !!drop_duplicates }),
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(t || res.statusText);
  }
  return res.json();
}
