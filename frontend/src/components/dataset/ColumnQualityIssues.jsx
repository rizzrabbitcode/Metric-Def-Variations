import React, { useMemo, useState, useEffect } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

export function friendlyStorageType(dtypeStr) {
  if (!dtypeStr) return '—';
  const s = String(dtypeStr);
  if (s === 'object') return 'Text';
  if (s.includes('int') || s.includes('Int') || s.includes('float')) return 'Number';
  if (s.includes('datetime') || s.includes('date')) return 'Date';
  if (s === 'bool' || s === 'boolean') return 'Yes / No';
  return s.length > 24 ? `${s.slice(0, 22)}…` : s;
}

export function expectedTypeLabel(issues) {
  const codes = new Set((issues || []).map((i) => i.code));
  if (codes.has('numeric_as_text')) {
    if (codes.has('placeholders') || codes.has('inconsistent_whitespace')) return 'Number (after cleanup)';
    return 'Number';
  }
  if (codes.has('placeholders')) return 'Text (cleaned)';
  if (codes.has('inconsistent_whitespace')) return 'Text (trimmed)';
  if (codes.has('missing_high')) return 'Same';
  return '—';
}

function rowSeverity(issues) {
  return (issues || []).reduce((sum, iss) => sum + (iss.count != null && iss.count > 0 ? iss.count : 1), 0);
}

/**
 * Single consolidated column table: current / expected types, issue weight, missing %, unique.
 */
export default function ColumnQualityIssues({ columnStats, defaultExpanded }) {
  const rows = useMemo(() => {
    const all = [...(columnStats || [])];
    const withIssues = all.filter((c) => (c.issues || []).length > 0);
    const clean = all.filter((c) => !(c.issues || []).length);
    withIssues.sort((a, b) => {
      const sb = rowSeverity(b.issues);
      const sa = rowSeverity(a.issues);
      if (sb !== sa) return sb - sa;
      return String(a.name).localeCompare(String(b.name));
    });
    clean.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return [...withIssues, ...clean];
  }, [columnStats]);

  const total = rows.length;
  const withCount = rows.filter((c) => (c.issues || []).length > 0).length;
  const autoExpand = total > 0 && total <= 8;
  const initialOpen = defaultExpanded !== undefined && defaultExpanded !== null ? defaultExpanded : autoExpand;
  const [open, setOpen] = useState(initialOpen);

  useEffect(() => {
    const next = defaultExpanded !== undefined && defaultExpanded !== null ? defaultExpanded : (total <= 8 && total > 0);
    setOpen(next);
  }, [columnStats, defaultExpanded, total]);

  if (!rows.length) return null;

  return (
    <div className="mt-3 border border-gray-100 rounded-lg overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between px-3 py-2 bg-gray-50 text-left text-xs font-semibold text-gray-800 hover:bg-gray-100"
      >
        <span>Column details ({total} columns{withCount > 0 ? `, ${withCount} with issues` : ''})</span>
        {open ? <ChevronUp size={14} className="text-gray-500 shrink-0" /> : <ChevronDown size={14} className="text-gray-500 shrink-0" />}
      </button>
      {open && (
        <div className="overflow-x-auto max-h-80 overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="bg-gray-50 sticky top-0 z-[1]">
              <tr className="text-left text-gray-500">
                <th className="px-3 py-2 font-medium">Column</th>
                <th className="px-3 py-2 font-medium whitespace-nowrap">Current</th>
                <th className="px-3 py-2 font-medium whitespace-nowrap">Expected</th>
                <th className="px-3 py-2 font-medium text-right whitespace-nowrap"># Issues</th>
                <th className="px-3 py-2 font-medium text-right whitespace-nowrap">Missing</th>
                <th className="px-3 py-2 font-medium text-right whitespace-nowrap">Unique</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 bg-white">
              {rows.map((col) => {
                const nIssues = (col.issues || []).length ? rowSeverity(col.issues) : 0;
                const title = (col.issues || []).length
                  ? (col.issues || []).map((i) => (i.count != null && i.count > 0 ? `${i.code}: ${i.count}` : i.code)).join(' · ')
                  : '';
                return (
                  <tr key={col.name} className="hover:bg-gray-50/80 align-top" title={title || undefined}>
                    <td className="px-3 py-2 font-medium text-gray-900 max-w-[120px]">
                      <span className="truncate block" title={col.name}>{col.name}</span>
                    </td>
                    <td className="px-3 py-2 text-gray-700 whitespace-nowrap">{friendlyStorageType(col.dtype)}</td>
                    <td className="px-3 py-2 text-gray-700 whitespace-nowrap">{expectedTypeLabel(col.issues)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-gray-800 font-medium">
                      {nIssues > 0 ? nIssues.toLocaleString() : '—'}
                    </td>
                    <td className={`px-3 py-2 text-right tabular-nums ${col.missing_pct > 5 ? 'text-amber-700 font-medium' : 'text-gray-500'}`}>
                      {col.missing_pct > 0 ? `${col.missing_pct}%` : '—'}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-gray-500">
                      {col.unique_count != null ? col.unique_count.toLocaleString() : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
