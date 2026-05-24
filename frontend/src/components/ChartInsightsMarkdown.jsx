import React from 'react';
import ReactMarkdown from 'react-markdown';
import { Sparkles } from 'lucide-react';

const mdComponents = {
  p: (props) => (
    <p
      className="mb-2 last:mb-0 text-gray-700 text-xs leading-relaxed break-words"
      {...props}
    />
  ),
  ul: (props) => (
    <ul className="mb-2 last:mb-0 list-disc pl-4 text-gray-700 text-xs break-words" {...props} />
  ),
  ol: (props) => (
    <ol className="mb-2 last:mb-0 list-decimal pl-4 text-gray-700 text-xs break-words" {...props} />
  ),
  li: (props) => <li className="leading-relaxed break-words mb-2 last:mb-0" {...props} />,
  strong: (props) => <strong className="font-semibold text-gray-900" {...props} />,
  em: (props) => <em className="italic text-gray-700" {...props} />,
  h1: (props) => (
    <h1 className="text-sm font-semibold text-gray-800 mb-2 mt-1 first:mt-0 break-words" {...props} />
  ),
  h2: (props) => (
    <h2 className="text-sm font-semibold text-gray-800 mb-2 mt-2 first:mt-0 break-words" {...props} />
  ),
  h3: (props) => (
    <h3 className="text-xs font-semibold text-gray-800 mb-1 mt-2 first:mt-0 break-words" {...props} />
  ),
  code: (props) => (
    <code
      className="rounded bg-gray-100 px-1 py-0.5 font-mono text-[11px] text-gray-800 break-all"
      {...props}
    />
  ),
  pre: (props) => (
    <pre
      className="mb-2 max-h-64 overflow-auto rounded-md border border-gray-200 bg-gray-50 p-2 text-[11px] text-gray-800 whitespace-pre-wrap break-words"
      {...props}
    />
  ),
  blockquote: (props) => (
    <blockquote
      className="border-l-2 border-yellow-400 pl-2 italic text-gray-600 my-2 text-xs break-words"
      {...props}
    />
  ),
  a: (props) => (
    <a className="text-amber-700 underline hover:text-amber-900 break-all" target="_blank" rel="noreferrer" {...props} />
  ),
};

/**
 * Strip duplicate bullet characters that appear when the AI returns
 * markdown list items whose text already starts with a literal • symbol.
 * e.g. "* •New York..." → "* New York..."
 */
function cleanInsightMarkdown(raw) {
  return raw
    .split('\n')
    .map(line => line.replace(/^(\s*[-*]\s+)[•·]\s*/, '$1'))
    .join('\n');
}

/**
 * Build one markdown string from /chart-insights API JSON (snake_case).
 */
export function composeInsightMarkdownFromApiResult(result) {
  if (!result || typeof result !== 'object') return '';
  const hasContext = result.has_context === true;
  if (hasContext) {
    return (
      (result.context_insights || result.generic_insights || result.insight || '').trim() ||
      'No insights generated'
    );
  }
  return (result.generic_insights || result.insight || '').trim() || 'No insights generated';
}

/**
 * Build markdown from node `data.preloadedInsights` (camelCase).
 */
export function composeInsightMarkdownFromPreloaded(preloaded) {
  if (!preloaded || typeof preloaded !== 'object') return '';
  const hasContext = preloaded.hasContext === true;
  if (hasContext) {
    return (
      (preloaded.contextInsights || preloaded.genericInsights || preloaded.insight || '').trim() ||
      ''
    );
  }
  return (preloaded.genericInsights || preloaded.insight || '').trim() || '';
}

/**
 * Shared sticky header + shell for the Chart Insights TLDraw shape.
 * Dark drag header + white body + light yellow border, no shadow.
 *
 * Props:
 *   chartTitle   — subtitle shown under "Chart Insights" in the header
 *   headerActions — React node rendered in the right side of the header (icon buttons)
 *   scrollRef    — ref attached to the scrollable content div (for wheel isolation)
 *   children     — content rendered inside the scrollable body
 */
export function InsightsStickyChrome({ chartTitle = '', headerActions = null, scrollRef = null, children }) {
  return (
    <div
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        borderRadius: '10px',
        border: '1px solid #fde68a',
        overflow: 'hidden',
        fontFamily: 'system-ui, -apple-system, sans-serif'
      }}
    >
      {/* ── Light yellow draggable header ── */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '8px 10px',
          backgroundColor: '#fef9c3',
          cursor: 'grab',
          userSelect: 'none',
          borderBottom: '1px solid #fde68a',
          flexShrink: 0
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '7px', minWidth: 0 }}>
          <Sparkles size={14} style={{ color: '#92400e', flexShrink: 0 }} aria-hidden />
          <div style={{ minWidth: 0 }}>
            <span style={{ fontSize: '12px', fontWeight: 700, color: '#111827', letterSpacing: '0.01em', display: 'block' }}>
              Chart Insights
            </span>
            {chartTitle ? (
              <span
                style={{
                  fontSize: '11px',
                  color: '#6b7280',
                  display: 'block',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap'
                }}
                title={chartTitle}
              >
                {chartTitle}
              </span>
            ) : null}
          </div>
        </div>
        {headerActions ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
            {headerActions}
          </div>
        ) : null}
      </div>

      {/* ── Scrollable white body ── */}
      <div
        ref={scrollRef}
        style={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: '#ffffff',
          borderRadius: '0 0 10px 10px',
          overflowY: 'auto',
          padding: '10px 12px 12px'
        }}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * Shared markdown body for chart insights.
 * Preprocesses text to fix duplicate bullet characters before rendering.
 */
export function ChartInsightsMarkdown({ children, className = '' }) {
  const raw = children == null ? '' : String(children);
  if (!raw.trim()) {
    return (
      <p style={{ fontSize: '12px', color: '#9ca3af', margin: 0, fontStyle: 'italic' }}>
        No insights yet.
      </p>
    );
  }
  return (
    <div className={`chart-insights-markdown ${className}`.trim()}>
      <ReactMarkdown components={mdComponents}>{cleanInsightMarkdown(raw)}</ReactMarkdown>
    </div>
  );
}

export default ChartInsightsMarkdown;
