import React from 'react';
import ReactMarkdown from 'react-markdown';
import { Sparkles } from 'lucide-react';

const mdComponents = {
  p: (props) => (
    <p
      className="mb-2 last:mb-0 text-yellow-900 text-xs leading-relaxed break-words"
      {...props}
    />
  ),
  ul: (props) => (
    <ul className="mb-2 last:mb-0 list-disc pl-4 text-yellow-900 text-xs space-y-1 break-words" {...props} />
  ),
  ol: (props) => (
    <ol className="mb-2 last:mb-0 list-decimal pl-4 text-yellow-900 text-xs space-y-1 break-words" {...props} />
  ),
  li: (props) => <li className="leading-relaxed break-words" {...props} />,
  strong: (props) => <strong className="font-semibold text-yellow-950" {...props} />,
  em: (props) => <em className="italic text-yellow-900" {...props} />,
  h1: (props) => (
    <h1 className="text-sm font-semibold text-yellow-900 mb-2 mt-1 first:mt-0 break-words" {...props} />
  ),
  h2: (props) => (
    <h2 className="text-sm font-semibold text-yellow-900 mb-2 mt-2 first:mt-0 break-words" {...props} />
  ),
  h3: (props) => (
    <h3 className="text-xs font-semibold text-yellow-900 mb-1 mt-2 first:mt-0 break-words" {...props} />
  ),
  code: (props) => (
    <code
      className="rounded bg-yellow-200/80 px-1 py-0.5 font-mono text-[11px] text-yellow-950 break-all"
      {...props}
    />
  ),
  pre: (props) => (
    <pre
      className="mb-2 max-h-64 overflow-auto rounded-md border border-yellow-300/60 bg-yellow-200/40 p-2 text-[11px] text-yellow-950 whitespace-pre-wrap break-words"
      {...props}
    />
  ),
  blockquote: (props) => (
    <blockquote
      className="border-l-2 border-yellow-400 pl-2 italic text-yellow-800 my-2 text-xs break-words"
      {...props}
    />
  ),
  a: (props) => (
    <a className="text-amber-700 underline hover:text-amber-900 break-all" target="_blank" rel="noreferrer" {...props} />
  ),
};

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
 * Shared sticky header + shell (TLDraw insight textbox and legacy previews).
 * Matches InsightStickyNote: yellow card, Sparkles + "Chart Insights", optional chart title line.
 */
export function InsightsStickyChrome({ chartTitle = '', headerActions = null, children }) {
  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden rounded-lg border-2 border-yellow-300 bg-yellow-100 shadow-lg select-text">
      <div className="flex-shrink-0 p-3 pb-0">
        <div className="mb-2 flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <Sparkles className="mt-0.5 h-4 w-4 flex-shrink-0 text-yellow-800" aria-hidden />
            <div className="min-w-0">
              <h4 className="text-sm font-semibold leading-tight text-yellow-800">Chart Insights</h4>
              {chartTitle ? (
                <p className="mt-0.5 truncate text-xs text-yellow-700" title={chartTitle}>
                  {chartTitle}
                </p>
              ) : null}
            </div>
          </div>
          {headerActions ? <div className="flex flex-shrink-0 gap-1">{headerActions}</div> : null}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-3 pt-0">{children}</div>
    </div>
  );
}

/**
 * Shared markdown body for chart insights (sticky note + TLDraw insight textboxes).
 */
export function ChartInsightsMarkdown({ children, className = '' }) {
  const raw = children == null ? '' : String(children);
  if (!raw.trim()) return null;
  return (
    <div className={`chart-insights-markdown ${className}`.trim()}>
      <ReactMarkdown components={mdComponents}>{raw}</ReactMarkdown>
    </div>
  );
}

export default ChartInsightsMarkdown;
