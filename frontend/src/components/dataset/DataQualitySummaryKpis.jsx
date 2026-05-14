import React from 'react';

export function countColumnsWithIssues(columnStats) {
  return (columnStats || []).filter((c) => (c.issues || []).length > 0).length;
}

/**
 * Tier-1 summary: score, columns needing attention, optional duplicate sample note.
 */
export default function DataQualitySummaryKpis({ quality }) {
  if (!quality) return null;
  const total = quality.columns ?? (quality.column_stats || []).length ?? 0;
  const affected = countColumnsWithIssues(quality.column_stats);
  const score = quality.quality_score;
  const dups = quality.duplicate_rows ?? 0;

  return (
    <div className="rounded-lg border border-gray-200 bg-white px-3 py-2.5 flex flex-wrap items-baseline gap-x-4 gap-y-2 text-sm">
      {score != null && (
        <div className="flex items-baseline gap-2">
          <span className="text-xs text-gray-500">Quality score</span>
          <span className="text-base font-bold tabular-nums text-orange-800">
            {Number(score).toFixed(1)}%
          </span>
        </div>
      )}
      <div className="hidden sm:block w-px h-5 bg-gray-200 shrink-0" aria-hidden />
      <p className="text-sm text-gray-800">
        <span className="font-semibold tabular-nums">{affected}</span>
        <span className="text-gray-500"> of </span>
        <span className="font-semibold tabular-nums">{total}</span>
        <span className="text-gray-600"> columns need attention</span>
      </p>
      {dups > 0 && (
        <>
          <div className="hidden sm:block w-px h-5 bg-gray-200 shrink-0" aria-hidden />
          <p className="text-xs text-amber-800">
            {dups.toLocaleString()} duplicate row{dups === 1 ? '' : 's'} in sample
          </p>
        </>
      )}
    </div>
  );
}
