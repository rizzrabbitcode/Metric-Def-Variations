/**
 * AgentSidebarPanel
 *
 * New AI sidebar that mirrors the tldraw Agent Starter Kit UX:
 *   - Real token-streaming responses (via SSE /agent-stream)
 *   - Full multi-turn conversation memory
 *   - Action log with per-action icons and descriptions
 *   - Context chips showing what the agent can currently see
 *   - Spatial controls (highlight, move, align, distribute)
 *   - Viewport-aware context (BlurryShapes + PeripheralClusters)
 *
 * Drop-in compatible with AgentChatPanel's prop interface.
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';
import ExecutionLog from '../components/ui/ExecutionLog';
import { useConfig } from '../contexts/ConfigContext';
import {
  getEnhancedCanvasContext,
  getViewportAwareContext,
} from './canvasSnapshot';
import { executeActions } from './actionExecutor';
import { validateActionsSafe } from './validation';
import {
  Loader2, AlertCircle, Trash2, ArrowUp, ChevronDown, ChevronRight,
  Eye, Map, BarChart2, Layers, Move, AlignLeft, ZoomIn, Grid,
  LayoutDashboard, GitBranch, TrendingUp, PieChart, X,
} from 'lucide-react';

// ─── Analysis Flow Config ─────────────────────────────────────────────────────
const FLOW_CONFIGS = [
  {
    id: 'dashboard',
    icon: <LayoutDashboard className="w-4 h-4" />,
    heading: 'Detailed Dashboard',
    description: 'Full multi-chart dashboard from your objective',
    placeholder: 'Describe a business objective or area to explore...',
    endpoint: 'unified-agent',
  },
  {
    id: 'correlation',
    icon: <GitBranch className="w-4 h-4" />,
    heading: 'Correlation Analysis',
    description: 'Investigate why a metric is changing — ranked drivers and correlates',
    placeholder: 'Why is my revenue dropping? What\'s driving churn?',
    endpoint: 'analysis-path',
  },
  {
    id: 'trend',
    icon: <TrendingUp className="w-4 h-4" />,
    heading: 'Trend & Seasonality',
    description: 'How is a metric moving over time? Spot patterns and cycles',
    placeholder: 'How has sales volume changed over the past year?',
    endpoint: 'analysis-path',
  },
  {
    id: 'pareto',
    icon: <PieChart className="w-4 h-4" />,
    heading: 'Pareto / Segmentation',
    description: 'Which 20% of segments drive 80% of the result?',
    placeholder: 'Which products / regions drive most of our revenue?',
    endpoint: 'analysis-path',
  },
];

// ─── Session ID ───────────────────────────────────────────────────────────────
function generateSessionId() {
  return 'sid-' + Math.random().toString(36).slice(2, 11) + '-' + Date.now();
}

// ─── Action metadata (icon + label for the action log) ────────────────────────
const ACTION_META = {
  create_chart:        { icon: <BarChart2 className="w-3 h-3" />, label: 'Created chart' },
  create_kpi:          { icon: <Layers className="w-3 h-3" />,    label: 'Created KPI' },
  create_insight:      { icon: <Eye className="w-3 h-3" />,       label: 'Added insight' },
  create_dashboard:    { icon: <Grid className="w-3 h-3" />,      label: 'Created dashboard' },
  generate_chart_insights: { icon: <Eye className="w-3 h-3" />,   label: 'Generated insights' },
  show_table:          { icon: <Layers className="w-3 h-3" />,    label: 'Showed table' },
  arrange_elements:    { icon: <AlignLeft className="w-3 h-3" />, label: 'Arranged elements' },
  move_shape:          { icon: <Move className="w-3 h-3" />,      label: 'Moved shape' },
  highlight_shape:     { icon: <ZoomIn className="w-3 h-3" />,    label: 'Highlighted shape' },
  align_shapes:        { icon: <AlignLeft className="w-3 h-3" />, label: 'Aligned shapes' },
  distribute_shapes:   { icon: <Grid className="w-3 h-3" />,      label: 'Distributed shapes' },
  ai_query:            { icon: <Eye className="w-3 h-3" />,       label: 'Queried data' },
  create_shape:        { icon: <Map className="w-3 h-3" />,       label: 'Created shape' },
  create_arrow:        { icon: <Map className="w-3 h-3" />,       label: 'Created arrow' },
  create_text:         { icon: <Map className="w-3 h-3" />,       label: 'Added text' },
  highlight_element:   { icon: <ZoomIn className="w-3 h-3" />,    label: 'Highlighted element' },
};

function getActionMeta(type) {
  return ACTION_META[type] || { icon: <Layers className="w-3 h-3" />, label: type };
}

// ─── Utility ──────────────────────────────────────────────────────────────────
function stripMarkdown(text) {
  if (!text) return '';
  return text
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^[\s]*[-*]\s+/gm, '• ')
    .replace(/^#+\s+/gm, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();
}

// ─── Sub-components ───────────────────────────────────────────────────────────

/** Context chips shown above the input area */
function ContextChips({ viewportCtx, canvasContext }) {
  if (!viewportCtx) return null;
  const { viewportShapes, peripheralClusters } = viewportCtx;
  const selectedCount = (() => {
    try { return canvasContext?.editor?.getSelectedShapeIds()?.length ?? 0; } catch (_) { return 0; }
  })();

  return (
    <div className="flex flex-wrap gap-1 px-3 pt-2 pb-1">
      {viewportShapes.length > 0 && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-purple-100 text-purple-700">
          <Eye className="w-3 h-3" />
          Viewport: {viewportShapes.length} shape{viewportShapes.length !== 1 ? 's' : ''}
        </span>
      )}
      {peripheralClusters.length > 0 && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-gray-100 text-gray-600">
          <Map className="w-3 h-3" />
          Off-screen: {peripheralClusters.reduce((s, c) => s + c.count, 0)} shapes
        </span>
      )}
      {selectedCount > 0 && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-blue-100 text-blue-700">
          <AlignLeft className="w-3 h-3" />
          Selection: {selectedCount}
        </span>
      )}
    </div>
  );
}

/** Single action entry in the action log */
function ActionEntry({ action, result }) {
  const [expanded, setExpanded] = useState(false);
  const meta = getActionMeta(action.type);
  const hasDetail = action.reasoning || result?.message;

  return (
    <div className="flex items-start gap-1.5 py-0.5">
      <span className="mt-0.5 text-gray-400 shrink-0">{meta.icon}</span>
      <div className="flex-1 min-w-0">
        <div
          className="flex items-center gap-1 cursor-pointer group"
          onClick={() => hasDetail && setExpanded(v => !v)}
        >
          <span className="text-xs text-gray-600 truncate">{meta.label}</span>
          {action.type === 'create_chart' && action.dimensions && (
            <span className="text-[10px] text-gray-400 truncate">
              {action.measures?.join(', ')} by {action.dimensions?.join(', ')}
            </span>
          )}
          {hasDetail && (
            expanded
              ? <ChevronDown className="w-3 h-3 text-gray-400 shrink-0" />
              : <ChevronRight className="w-3 h-3 text-gray-400 shrink-0" />
          )}
        </div>
        {expanded && (
          <p className="text-[10px] text-gray-500 mt-0.5 leading-relaxed">
            {action.reasoning || result?.message}
          </p>
        )}
      </div>
    </div>
  );
}

/** AI Streaming message bubble */
function StreamingBubble({ streamText, isStreaming }) {
  return (
    <div className="bg-purple-50 rounded-lg overflow-hidden">
      {/* Header label */}
      <div className="flex items-center gap-1.5 px-3 py-1.5 border-b border-purple-100">
        <span className="w-1.5 h-1.5 bg-purple-400 rounded-full animate-pulse" />
        <span className="text-[10px] font-semibold text-purple-500 tracking-wide uppercase">
          Thinking…
        </span>
      </div>
      <div className="px-3 py-2 text-sm text-purple-900 prose prose-sm max-w-none">
        {streamText
          ? <ReactMarkdown>{streamText}</ReactMarkdown>
          : isStreaming && (
            <span className="inline-flex items-center gap-1 text-purple-400">
              <span className="w-1.5 h-1.5 bg-purple-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
              <span className="w-1.5 h-1.5 bg-purple-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
              <span className="w-1.5 h-1.5 bg-purple-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
            </span>
          )
        }
      </div>
    </div>
  );
}

/** Copy-to-clipboard button with transient "Copied!" feedback */
function CopyButton({ text, className = '' }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    navigator.clipboard.writeText(text || '').then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };
  return (
    <button
      onClick={handleCopy}
      title="Copy to clipboard"
      className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors ${
        copied
          ? 'bg-green-100 text-green-700 border border-green-200'
          : 'bg-white border border-gray-200 text-gray-500 hover:text-gray-700 hover:bg-gray-50'
      } ${className}`}
    >
      {copied ? (
        <>
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
          Copied
        </>
      ) : (
        <>
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
          Copy
        </>
      )}
    </button>
  );
}

/** Collapsible per-analysis entry for the Unified result bubble */
function AnalysisEntry({ analysis, index }) {
  const [codeOpen, setCodeOpen] = useState(false);
  const isSuccess = analysis.success !== false;

  return (
    <div className={`border rounded-lg mb-1.5 overflow-hidden ${isSuccess ? 'border-teal-100' : 'border-red-100'}`}>
      <div className="px-3 py-2">
        <p className="text-xs font-semibold text-gray-700 mb-1">
          {index + 1}. {analysis.question}
        </p>
        {analysis.insight && (
          <p className="text-xs text-gray-600 leading-relaxed">{analysis.insight}</p>
        )}
        {!isSuccess && (
          <p className="text-xs text-red-500 mt-1">Analysis did not produce chart data</p>
        )}
      </div>
      {analysis.python_code && (
        <div className="border-t border-gray-100">
          <button
            onClick={() => setCodeOpen(v => !v)}
            className="w-full flex items-center justify-between px-3 py-1.5 text-[11px] text-gray-500 hover:bg-gray-50 transition-colors"
          >
            <span className="font-medium">Python code</span>
            <span>{codeOpen ? '▲' : '▼'}</span>
          </button>
          {codeOpen && (
            <pre className="px-3 pb-3 text-[10px] text-green-800 bg-gray-900 overflow-x-auto leading-relaxed whitespace-pre-wrap">
              {analysis.python_code}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

/** Compact result bubble for Analysis Path mode — shows narrative + step list */
function AnalysisPathResultBubble({ message }) {
  return (
    <div className="flex items-start">
      <div className="flex-1">
        <div className="bg-violet-50 border border-violet-200 rounded-lg p-3 mb-2">
          <p className="text-[11px] font-semibold text-violet-700 mb-1 uppercase tracking-wide">Analysis Path</p>
          <p className="text-sm text-violet-900 leading-relaxed">{message.content}</p>
        </div>
        {message.steps?.length > 0 && (
          <div className="bg-white border border-gray-200 rounded-lg px-3 py-2 mb-1">
            <p className="text-[10px] font-medium text-gray-500 mb-1.5">Steps placed on canvas:</p>
            <ol className="space-y-1">
              {message.steps.map((s, i) => (
                <li key={i} className="flex items-center gap-2 text-xs text-gray-700">
                  <span className="w-4 h-4 rounded-full bg-violet-100 text-violet-700 text-[10px] flex items-center justify-center font-bold shrink-0">{i + 1}</span>
                  <span className="font-medium">{s.title}</span>
                  <span className="text-gray-400 text-[10px] capitalize">{s.step_type?.replace(/_/g, ' ')}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
        <p className="text-[10px] text-gray-400 mt-1">{message.timestamp?.toLocaleTimeString()}</p>
      </div>
    </div>
  );
}

/** Rich result bubble for Unified mode — shows summary + per-analysis detail + Python code */
function UnifiedResultBubble({ message }) {
  const [analysesOpen, setAnalysesOpen] = useState(true);

  return (
    <div className="flex items-start">
      <div className="flex-1">
        {/* Summary header */}
        <div className="bg-teal-50 border border-teal-200 rounded-lg p-3 mb-2">
          <p className="text-[11px] font-semibold text-teal-700 mb-1 uppercase tracking-wide">Unified Analysis</p>
          <p className="text-sm text-teal-900 leading-relaxed">{message.content}</p>
        </div>

        {/* Per-analysis breakdown */}
        {message.analyses_detail?.length > 0 && (
          <div className="bg-white border border-gray-200 rounded-lg mb-1">
            <button
              onClick={() => setAnalysesOpen(v => !v)}
              className="w-full flex items-center justify-between px-3 py-2 text-xs text-gray-600 hover:bg-gray-50 transition-colors"
            >
              <span className="font-medium">
                {message.analyses_detail.length} analysis{message.analyses_detail.length !== 1 ? 'es' : ''} run
              </span>
              <span className="text-gray-400">{analysesOpen ? '▲' : '▼'}</span>
            </button>
            {analysesOpen && (
              <div className="px-3 pb-2 border-t border-gray-100 pt-2">
                {message.analyses_detail.map((a, i) => (
                  <AnalysisEntry key={i} analysis={a} index={i} />
                ))}
              </div>
            )}
          </div>
        )}

        <p className="text-[10px] text-gray-400 mt-1">{message.timestamp?.toLocaleTimeString()}</p>
      </div>
    </div>
  );
}

/** Full message bubble (used for completed messages) */
function MessageBubble({ message, onAddToCanvas }) {
  const [actionsExpanded, setActionsExpanded] = useState(false);
  const isUser = message.type === 'user';
  const isError = message.type === 'error';
  const isAIAnswer = message.type === 'ai_answer';
  const isAgent = message.type === 'agent' || message.type === 'streaming';

  if (isAIAnswer) {
    return (
      <div className="flex items-start">
        <div className="flex-1">
          {message.merge_info && (
            <div className="mb-1.5 flex items-center gap-1.5 px-2 py-1 rounded-md bg-blue-100 border border-blue-200">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-blue-500 shrink-0"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><path d="M6 9v12"/></svg>
              <p className="text-[11px] text-blue-700 leading-snug">
                <span className="font-semibold">Joined view: </span>{message.merge_info}
              </p>
            </div>
          )}
          <div className="bg-blue-50 rounded-lg p-3">
            <div className="text-sm text-blue-900 prose prose-sm max-w-none">
              <ReactMarkdown>{message.answer}</ReactMarkdown>
            </div>
            {message.has_table && message.tabular_data?.length > 0 && (
              <div className="mt-3 overflow-x-auto">
                <table className="min-w-full border-collapse border border-blue-200 text-xs">
                  <thead>
                    <tr className="bg-blue-100">
                      {Object.keys(message.tabular_data[0]).map((h, i) => (
                        <th key={i} className="border border-blue-200 px-2 py-1 text-left text-blue-800 font-semibold">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {message.tabular_data.slice(0, 10).map((row, ri) => (
                      <tr key={ri}>
                        {Object.values(row).map((cell, ci) => (
                          <td key={ci} className="border border-blue-200 px-2 py-1 text-blue-800">{cell}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {message.tabular_data.length > 10 && (
                  <p className="text-[10px] text-blue-500 mt-1">Showing 10 of {message.tabular_data.length} rows</p>
                )}
              </div>
            )}
          </div>
          <div className="mt-2 flex items-center gap-2 flex-wrap">
            <button
              onClick={() => onAddToCanvas && onAddToCanvas(message)}
              className="px-3 py-1.5 bg-white border border-blue-300 text-blue-700 hover:bg-blue-50 rounded-lg text-xs font-medium transition-colors"
            >
              → Add to Canvas
            </button>
            <CopyButton text={message.answer} />
          </div>
          {/* Execution log — surfaces pipeline steps with zero extra LLM calls */}
          {(() => {
            const execSteps = [];
            if (message.merge_info) {
              execSteps.push({ label: 'Join applied', detail: message.merge_info });
            }
            if (message.python_code) {
              execSteps.push({ label: 'Generated query', code: message.python_code });
            }
            if (message.is_refined && message.raw_analysis) {
              execSteps.push({ label: 'Insight refinement', raw: message.raw_analysis });
            }
            return <ExecutionLog steps={execSteps} />;
          })()}
          <p className="text-[10px] text-gray-400 mt-1">{message.timestamp?.toLocaleTimeString()}</p>
        </div>
      </div>
    );
  }

  if (isAgent) {
    // Analysis Path mode gets its own step-list bubble
    if (message.mode === 'analysis_path' && message.steps?.length) {
      return <AnalysisPathResultBubble message={message} />;
    }
    // Unified mode gets its own rich bubble showing per-analysis detail + Python code
    if (message.mode === 'unified' && message.analyses_detail?.length) {
      return <UnifiedResultBubble message={message} />;
    }

    const hasActions = message.actions?.length > 0;
    return (
      <div className="flex items-start">
        <div className="flex-1">
          {message.content && (
            <div className="bg-purple-50 rounded-lg p-3 mb-2">
              <p className="text-sm text-purple-900 whitespace-pre-wrap">{message.content}</p>
            </div>
          )}
          {hasActions && (
            <div className="bg-white border border-gray-200 rounded-lg">
              <button
                className="w-full flex items-center justify-between px-3 py-2 text-xs text-gray-600 hover:bg-gray-50 transition-colors"
                onClick={() => setActionsExpanded(v => !v)}
              >
                <span className="font-medium">
                  {message.actions.length} action{message.actions.length !== 1 ? 's' : ''} taken
                </span>
                {actionsExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
              </button>
              {actionsExpanded && (
                <div className="px-3 pb-2 border-t border-gray-100 pt-2 space-y-0.5">
                  {message.actions.map((action, i) => (
                    <ActionEntry
                      key={i}
                      action={action}
                      result={message.results?.[i]}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
          <p className="text-[10px] text-gray-400 mt-1">{message.timestamp?.toLocaleTimeString()}</p>
        </div>
      </div>
    );
  }

  if (isUser) {
    return (
      <div className="flex items-start flex-row-reverse">
        <div className="flex-1 text-right">
          <div className="inline-block max-w-[85%] rounded-2xl px-3 py-2 bg-gray-900 text-white text-sm text-left">
            {message.content}
          </div>
          <div className="flex items-center justify-end gap-1 mt-1">
            <CopyButton text={message.content} />
            <p className="text-[10px] text-gray-400">{message.timestamp?.toLocaleTimeString()}</p>
          </div>
        </div>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="flex items-start gap-2 p-2 bg-red-50 border border-red-200 rounded-lg">
        <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
        <p className="text-xs text-red-700">{message.content}</p>
      </div>
    );
  }

  return null;
}

// ─── Main Component ────────────────────────────────────────────────────────────

export function AgentSidebarPanel({
  isOpen,
  onClose,
  datasetId,
  apiKey,
  canvasMessages,
  setCanvasMessages,
  askMessages,
  setAskMessages,
  unifiedMessages,
  setUnifiedMessages,
  analysisPathMessages,
  setAnalysisPathMessages,
  onTokenUsage,
  canvasContext,
  confirmedRelationships,
}) {
  const { selectedModel, gemmaModel } = useConfig();

  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [error, setError] = useState(null);
  const [mode, setMode] = useState('canvas');
  const [selectedFlow, setSelectedFlow] = useState('dashboard');
  const [flowPickerOpen, setFlowPickerOpen] = useState(false);
  const [executionProgress, setExecutionProgress] = useState(null);
  const [viewportCtx, setViewportCtx] = useState(null);

  const messagesEndRef = useRef(null);
  const sessionIdRef = useRef(generateSessionId());
  const abortRef = useRef(null);
  const textareaRef = useRef(null);

  const currentMessages =
    mode === 'canvas' ? canvasMessages :
    mode === 'ask'    ? askMessages :
    mode === 'unified' ? (unifiedMessages ?? []) :
    canvasMessages;

  const setCurrentMessages =
    mode === 'canvas' ? setCanvasMessages :
    mode === 'ask'    ? setAskMessages :
    mode === 'unified' ? (setUnifiedMessages ?? (() => {})) :
    setCanvasMessages;

  // Auto-scroll
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [currentMessages, streamingText]);

  // Refresh viewport context whenever the panel opens or mode changes
  useEffect(() => {
    if (!isOpen) return;
    try {
      const ctx = getViewportAwareContext(canvasContext?.editor, canvasContext?.nodes || []);
      setViewportCtx(ctx);
    } catch (_) {}
  }, [isOpen, mode, canvasContext]);

  // ── Add to Canvas (Ask mode) ──────────────────────────────────────────────
  const handleAddToCanvas = useCallback((message) => {
    const { setNodes, getViewportCenter } = canvasContext || {};
    if (!setNodes || !message.answer) return;
    const position = getViewportCenter ? getViewportCenter() : { x: 0, y: 0 };
    const id = `ai-answer-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    setNodes(nodes => nodes.concat({
      id, type: 'textbox', position, draggable: true, selectable: false,
      data: {
        text: `❓ ${message.query}\n\n💬 ${stripMarkdown(message.answer)}`,
        width: 350, height: 250, fontSize: 14, aiGenerated: true,
        createdBy: 'agent', createdAt: new Date().toISOString(),
      },
    }));
  }, [canvasContext]);

  // ── Clear conversation ────────────────────────────────────────────────────
  const handleClear = useCallback(() => {
    if (!currentMessages.length) return;
    const label = mode === 'canvas' ? 'Create' : mode === 'ask' ? 'Ask' : mode === 'analysis_path' ? 'Analysis Path' : 'Analyze';
    if (!window.confirm(`Clear ${label} conversation? This cannot be undone.`)) return;
    setCurrentMessages([]);
    setError(null);
    const oldId = sessionIdRef.current;
    sessionIdRef.current = generateSessionId();
    if (canvasContext?.API && oldId) {
      fetch(`${canvasContext.API}/conversation/${oldId}`, { method: 'DELETE' }).catch(() => {});
    }
  }, [currentMessages, mode, setCurrentMessages, canvasContext]);

  // ── Main streaming submit ──────────────────────────────────────────────────
  const handleSubmit = useCallback(async (e) => {
    e?.preventDefault();
    if (!input.trim() || loading) return;
    if (!datasetId) { setError('Please upload a dataset first'); return; }
    if (!apiKey) { setError('Please configure your Gemini API key'); return; }

    const userMessage = input.trim();
    setInput('');
    setError(null);
    setLoading(true);
    setStreamingText('');
    if (canvasContext?.trackAIUsed) canvasContext.trackAIUsed();

    setCurrentMessages(prev => [...prev, { type: 'user', content: userMessage, timestamp: new Date(), mode }]);

    // Refresh viewport context — store in local var so it's used in THIS request
    // (setViewportCtx schedules an async state update; reading viewportCtx from
    //  React state here would give the PREVIOUS request's context)
    let freshViewportCtx = null;
    try {
      freshViewportCtx = getViewportAwareContext(canvasContext?.editor, canvasContext?.nodes || []);
      setViewportCtx(freshViewportCtx); // still update state for the chips UI
    } catch (_) {}

    // Capture currently selected shapes at submit time
    const selectedShapes = (() => {
      try {
        const editor = canvasContext?.editor;
        if (!editor) return [];
        const ids = editor.getSelectedShapeIds() ?? [];
        return ids.map(id => {
          const shape = editor.getShape(id);
          if (!shape) return null;
          const bounds = editor.getShapePageBounds(shape);
          return {
            id,
            type: shape.type,
            title: shape.props?.title || shape.meta?.title || shape.props?.text?.slice(0, 60) || '',
            bounds: bounds ? { x: Math.round(bounds.x), y: Math.round(bounds.y), w: Math.round(bounds.w), h: Math.round(bounds.h) } : null,
          };
        }).filter(Boolean);
      } catch (_) { return []; }
    })();

    const enhancedContext = getEnhancedCanvasContext(canvasContext?.editor, canvasContext?.nodes || []);
    const recentHistory = currentMessages.slice(-6).map(m => ({
      role: m.type === 'user' ? 'user' : 'assistant',
      content: m.type === 'user' ? m.content : (m.content || m.answer || ''),
      mode: m.mode || mode,
    }));

    const body = JSON.stringify({
      user_query: userMessage,
      canvas_state: {
        ...enhancedContext,
        selected_shapes: selectedShapes,
        spatial_analysis: freshViewportCtx ? {
          viewport_shapes: freshViewportCtx.viewportShapes,
          peripheral_clusters: freshViewportCtx.peripheralClusters,
          viewport_bounds: freshViewportCtx.viewportBounds,
        } : undefined,
      },
      dataset_id: datasetId,
      api_key: apiKey,
      model: selectedModel,
      gemma_model: gemmaModel || undefined,
      mode,
      analysis_type: 'detailed',
      session_id: sessionIdRef.current,
      conversation_history: recentHistory,
      confirmed_relationships: confirmedRelationships && confirmedRelationships.length > 0
        ? confirmedRelationships
        : undefined,
      ...(mode === 'unified' && selectedFlow !== 'dashboard' ? { flow_type: selectedFlow } : {}),
    });

    // ── SSE streaming via /agent-stream ────────────────────────────────────
    try {
      const controller = new AbortController();
      abortRef.current = controller;

      const activeFlowConfig = FLOW_CONFIGS.find(f => f.id === selectedFlow) || FLOW_CONFIGS[0];
      const endpoint =
        mode === 'unified' && activeFlowConfig.endpoint !== 'unified-agent'
          ? `${canvasContext.API}/${activeFlowConfig.endpoint}` :
        mode === 'unified'
          ? `${canvasContext.API}/unified-agent` :
        `${canvasContext.API}/agent-stream`;
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: controller.signal,
      });

      if (!response.ok) {
        // Fallback to non-streaming endpoint if /agent-stream not available
        throw new Error(`Stream endpoint returned ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accumulated = '';
      let parsedActions = null;
      let donePayload = null;
      let agenticRedirected = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop(); // keep incomplete last line

        let currentEventType = null;
        for (const line of lines) {
          if (line.startsWith('event: ')) {
            currentEventType = line.slice(7).trim();
            continue;
          }

          if (line.startsWith('data: ')) {
            const rawData = line.slice(6).trim();
            if (!rawData) continue;
            let payload;
            try {
              payload = JSON.parse(rawData);
            } catch (_) {
              continue;
            }

            if (currentEventType === 'redirect') {
              reader.cancel();

              if (payload.endpoint === 'agentic-analyze') {
                // ── Inline agentic stream: execute each actions batch on arrival ──
                agenticRedirected = true;
                const agCtrl = new AbortController();
                abortRef.current = agCtrl;
                const agRes = await fetch(`${canvasContext.API}/agentic-analyze`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body,
                  signal: agCtrl.signal,
                });
                if (agRes.ok) {
                  const agReader = agRes.body.getReader();
                  let agBuf = '';
                  let agAcc = '';
                  const agActions = [];
                  let agEvent = null;
                  while (true) {
                    const { done: agDone, value: agVal } = await agReader.read();
                    if (agDone) break;
                    agBuf += decoder.decode(agVal, { stream: true });
                    const agLines = agBuf.split('\n');
                    agBuf = agLines.pop();
                    for (const agLine of agLines) {
                      if (agLine.startsWith('event: ')) { agEvent = agLine.slice(7).trim(); continue; }
                      if (agLine.startsWith('data: ')) {
                        const agRaw = agLine.slice(6).trim();
                        if (!agRaw) continue;
                        let agPl;
                        try { agPl = JSON.parse(agRaw); } catch (_) { continue; }
                        if (agPl.text !== undefined) { agAcc += agPl.text; setStreamingText(agAcc); }
                        if (agPl.session_id !== undefined) { donePayload = agPl; sessionIdRef.current = agPl.session_id; }
                        if (agPl.error) throw new Error(agPl.error);
                        if (agEvent === 'actions' && agPl.actions) {
                          agActions.push(...agPl.actions);
                        }
                      }
                    }
                  }
                  setStreamingText('');
                  for (const action of agActions) {
                    const val = validateActionsSafe({ actions: [action], reasoning: '' });
                    if (val.success) {
                      await executeActions([action], { ...canvasContext, datasetId, currentQuery: 'agentic', mode: 'agentic' });
                    }
                  }
                  setCurrentMessages(prev => [...prev, {
                    type: 'agent', content: agAcc,
                    actions: agActions, results: [],
                    analyses_detail: agActions.find(a => a.type === 'create_dashboard')?.analyses_detail || [],
                    steps: agActions.find(a => a.type === 'create_analysis_path')?.steps || [],
                    timestamp: new Date(), mode: 'agentic',
                  }]);
                  accumulated = agAcc;
                }
                break;
              }

              // ── Redirect to /unified-agent ──
              const redirectEndpoint = `${canvasContext.API}/${payload.endpoint}`;
              const redirectController = new AbortController();
              abortRef.current = redirectController;
              const redirectResponse = await fetch(redirectEndpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body,
                signal: redirectController.signal,
              });
              if (redirectResponse.ok) {
                const redirectReader = redirectResponse.body.getReader();
                let rBuf = '';
                while (true) {
                  const { done: rDone, value: rVal } = await redirectReader.read();
                  if (rDone) break;
                  rBuf += decoder.decode(rVal, { stream: true });
                  const rLines = rBuf.split('\n');
                  rBuf = rLines.pop();
                  let rEventType = null;
                  for (const rLine of rLines) {
                    if (rLine.startsWith('event: ')) { rEventType = rLine.slice(7).trim(); continue; }
                    if (rLine.startsWith('data: ')) {
                      const rRaw = rLine.slice(6).trim();
                      if (!rRaw) continue;
                      let rPayload;
                      try { rPayload = JSON.parse(rRaw); } catch (_) { continue; }
                      if (rPayload.text !== undefined) { accumulated += rPayload.text; setStreamingText(accumulated); }
                      if (rPayload.actions !== undefined) parsedActions = rPayload;
                      if (rPayload.session_id !== undefined) { donePayload = rPayload; sessionIdRef.current = rPayload.session_id; }
                      if (rPayload.error) throw new Error(rPayload.error);
                    }
                  }
                }
              }
              break; // stop reading original stream
            }

            if (payload.text !== undefined) {
              accumulated += payload.text;
              setStreamingText(accumulated);
            }
            if (payload.actions !== undefined) {
              parsedActions = payload;
            }
            if (payload.session_id !== undefined) {
              donePayload = payload;
              sessionIdRef.current = payload.session_id;
            }
            if (payload.error) {
              throw new Error(payload.error);
            }
          }
        }
      }

      // Token usage
      if (donePayload?.token_usage && onTokenUsage) {
        const usage = donePayload.token_usage;
        const inputCost = ((usage.inputTokens || 0) / 1e6) * 0.075;
        const outputCost = ((usage.outputTokens || 0) / 1e6) * 0.30;
        onTokenUsage({ ...usage, estimatedCost: inputCost + outputCost });
      }

      if (agenticRedirected) return; // message already built inline above

      if (!parsedActions) throw new Error('No actions received from stream');

      // ── Ask mode result ──
      // Also render in canvas mode when there are no chart/canvas actions
      // (e.g. Tier 2 DuckDB text answers) so results are not silently lost.
      const hasChartActions = parsedActions.actions?.some(
        a => a.type === 'create_chart' || a.type === 'create_insight' || a.type === 'ai_explore'
      );
      if (parsedActions.ask_mode_result && (mode === 'ask' || !hasChartActions)) {
        const aiResult = parsedActions.ask_mode_result;
        setCurrentMessages(prev => [...prev, {
          type: 'ai_answer',
          query: aiResult.query,
          answer: aiResult.answer,
          raw_analysis: aiResult.raw_analysis || '',
          is_refined: aiResult.is_refined || false,
          python_code: aiResult.python_code,
          tabular_data: aiResult.tabular_data || [],
          has_table: aiResult.has_table || false,
          merge_info: aiResult.merge_info || null,
          timestamp: new Date(),
          mode,
        }]);
        setStreamingText('');
        setLoading(false);
        return;
      }

      // ── Canvas / Unified mode: execute actions ──
      // Unified mode emits create_dashboard actions handled by the same executor
      const validation = validateActionsSafe(parsedActions);
      if (!validation.success) throw new Error(`Invalid actions: ${validation.error}`);
      const validated = validation.data;

      if (validated.actions.length > 3) {
        setExecutionProgress({ current: 0, total: validated.actions.length, currentAction: 'Executing actions...' });
      }

      const effectiveDatasetId = parsedActions.merged_dataset_id || datasetId;
      const mergeInfoCanvas = parsedActions.merge_info || null;

      const results = await executeActions(validated.actions, {
        ...canvasContext,
        datasetId: effectiveDatasetId,
        currentQuery: userMessage,
        mode,
      });

      setExecutionProgress(null);

      const successCount = results.filter(r => r.success).length;
      const failCount = results.filter(r => !r.success).length;

      let content = '';
      if (mergeInfoCanvas) {
        content += `🔗 Joined view: ${mergeInfoCanvas}\n`;
      }
      if (successCount > 0) {
        content += `✅ ${successCount} action${successCount !== 1 ? 's' : ''} completed`;
        results.filter(r => r.success).forEach(r => { content += `\n• ${r.message}`; });
      }
      if (failCount > 0) {
        content += `\n❌ ${failCount} action${failCount !== 1 ? 's' : ''} failed`;
        results.filter(r => !r.success).forEach(r => { content += `\n• ${r.message}`; });
      }

      // For analysis_path mode, attach step metadata for the result bubble
      const firstAction = validated.actions[0] || {};
      setCurrentMessages(prev => [...prev, {
        type:             'agent',
        content:          content || accumulated,
        actions:          validated.actions,
        results,
        analyses_detail:  firstAction.analyses_detail || [],
        steps:            firstAction.steps || [],               // analysis_path steps
        timestamp:        new Date(),
        mode,
      }]);

    } catch (streamErr) {
      // ── Fallback to non-streaming /agent-query ──────────────────────────
      if (streamErr.name === 'AbortError') {
        setLoading(false);
        setStreamingText('');
        return;
      }

      console.warn('⚠️ Streaming failed, falling back to /agent-query:', streamErr.message);
      setStreamingText('');

      try {
        const response = await fetch(`${canvasContext.API}/agent-query`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        });
        if (!response.ok) {
          const errData = await response.json().catch(() => ({ detail: 'Unknown error' }));
          throw new Error(errData.detail || 'Agent query failed');
        }
        const data = await response.json();
        if (data.session_id) sessionIdRef.current = data.session_id;

        if (data.token_usage && onTokenUsage) {
          const usage = data.token_usage;
          const inputCost = (usage.inputTokens / 1e6) * 0.075;
          const outputCost = (usage.outputTokens / 1e6) * 0.30;
          onTokenUsage({ ...usage, estimatedCost: inputCost + outputCost });
        }

        if (mode === 'ask' && data.ask_mode_result) {
          const aiResult = data.ask_mode_result;
          setCurrentMessages(prev => [...prev, {
            type: 'ai_answer', query: aiResult.query, answer: aiResult.answer,
            raw_analysis: aiResult.raw_analysis || '', is_refined: aiResult.is_refined || false,
            python_code: aiResult.python_code, tabular_data: aiResult.tabular_data || [],
            has_table: aiResult.has_table || false, merge_info: aiResult.merge_info || null,
            timestamp: new Date(), mode,
          }]);
          setLoading(false);
          return;
        }

        const validation = validateActionsSafe(data);
        if (!validation.success) throw new Error(`Invalid actions: ${validation.error}`);
        const validated = validation.data;
        const fallbackDatasetId = data.merged_dataset_id || datasetId;
        const results = await executeActions(validated.actions, {
          ...canvasContext,
          datasetId: fallbackDatasetId,
          currentQuery: userMessage,
          mode,
        });
        const successCount = results.filter(r => r.success).length;
        let content = data.merge_info ? `🔗 Joined view: ${data.merge_info}\n` : '';
        content += `✅ ${successCount} action${successCount !== 1 ? 's' : ''} completed`;
        results.filter(r => r.success).forEach(r => { content += `\n• ${r.message}`; });

        setCurrentMessages(prev => [...prev, {
          type: 'agent', content, actions: validated.actions, results, timestamp: new Date(), mode,
        }]);

      } catch (fallbackErr) {
        setError(fallbackErr.message);
        setCurrentMessages(prev => [...prev, {
          type: 'error', content: `❌ ${fallbackErr.message}`, timestamp: new Date(), mode,
        }]);
      }
    } finally {
      setLoading(false);
      setStreamingText('');
      setExecutionProgress(null);
    }
  }, [input, loading, mode, selectedFlow, datasetId, apiKey, canvasContext, currentMessages, viewportCtx, onTokenUsage, setCurrentMessages]);

  // ── Empty state prompts ───────────────────────────────────────────────────
  const emptyState = {
    canvas: {
      icon: '📊', title: 'Create',
      subtitle: 'Create charts, shapes, and insights',
      examples: [
        'Show me revenue by region',
        'Create a sales dashboard',
        'Draw a red rectangle around the KPI cards',
        "Add a sticky note near the revenue chart",
        "Add a title 'Q4 Dashboard'",
        'Align all charts in a grid',
      ],
    },
    ask: {
      icon: '💬', title: 'Ask Mode',
      subtitle: 'Get analytical answers from your data',
      examples: ['Which products have the highest margin?', 'What is the average revenue?', 'Find outliers in the data'],
    },
    unified: {
      icon: '🔍', title: 'Deep Analysis',
      subtitle: 'Get a full dashboard or step-by-step investigation — AI decides which based on your question',
      examples: [
        'Help me understand what is driving revenue',
        'Give me a complete overview of sales performance',
        'Why is my revenue dropping?',
        'What is causing customer churn to rise?',
        'What should I focus on to improve profitability?',
      ],
    },
  };
  const empty = emptyState[mode] || emptyState.canvas;

  return (
    <div className="flex flex-col h-full bg-white">
      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <div className="p-3 border-b border-gray-200">
        <div className="flex items-center justify-between">
          <div className="flex flex-col gap-1.5 w-full">
            <div className="flex items-center gap-1 border border-gray-200 rounded-lg p-0.5 flex-wrap">
              {[
                { id: 'canvas',  label: 'Create',  color: 'bg-purple-600', title: 'Create and manipulate charts, shapes, and layout on the canvas' },
                { id: 'ask',     label: 'Ask',     color: 'bg-blue-600',   title: 'Get factual answers from your data' },
                { id: 'unified', label: 'Analyze', color: 'bg-teal-600',   title: 'Deep analysis — dashboard or investigation' },
              ].map(({ id: m, label, color, title }) => (
                <button
                  key={m}
                  onClick={() => { setMode(m); }}
                  title={title}
                  className={`px-2.5 py-1.5 rounded text-xs font-medium transition-colors ${
                    mode === m ? `${color} text-white` : 'text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {/* Flow picker — shown only in Analyze (unified) mode */}
            {mode === 'unified' && (() => {
              const activeFlow = FLOW_CONFIGS.find(f => f.id === selectedFlow) || FLOW_CONFIGS[0];
              return (
                <div className="relative">
                  {/* Collapsed summary bar */}
                  <button
                    onClick={() => setFlowPickerOpen(o => !o)}
                    className="w-full flex items-center gap-2 px-3 py-2 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg text-xs font-medium text-teal-800 transition-colors"
                  >
                    <span className="text-teal-600">{activeFlow.icon}</span>
                    <span className="flex-1 text-left">{activeFlow.heading}</span>
                    <ChevronDown className={`w-3.5 h-3.5 text-teal-500 transition-transform ${flowPickerOpen ? 'rotate-180' : ''}`} />
                  </button>

                  {/* Dropdown */}
                  {flowPickerOpen && (
                    <div className="absolute top-full left-0 right-0 z-50 mt-1 bg-white border border-gray-200 rounded-xl shadow-lg overflow-hidden">
                      <div className="flex items-center justify-between px-3 py-2 border-b border-gray-100">
                        <span className="text-xs font-semibold text-gray-600">Select analysis type</span>
                        <button onClick={() => setFlowPickerOpen(false)} className="p-0.5 text-gray-400 hover:text-gray-600 rounded">
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="p-1.5 space-y-1">
                        {FLOW_CONFIGS.map(flow => (
                          <button
                            key={flow.id}
                            onClick={() => { setSelectedFlow(flow.id); setFlowPickerOpen(false); }}
                            className={`w-full flex items-start gap-3 px-3 py-2.5 rounded-lg text-left transition-colors ${
                              selectedFlow === flow.id
                                ? 'bg-teal-50 border border-teal-200'
                                : 'hover:bg-gray-50 border border-transparent'
                            }`}
                          >
                            <span className={`mt-0.5 shrink-0 ${selectedFlow === flow.id ? 'text-teal-600' : 'text-gray-400'}`}>
                              {flow.icon}
                            </span>
                            <div className="min-w-0">
                              <p className={`text-xs font-medium ${selectedFlow === flow.id ? 'text-teal-800' : 'text-gray-800'}`}>
                                {flow.heading}
                              </p>
                              <p className="text-[11px] text-gray-500 mt-0.5 leading-snug">{flow.description}</p>
                            </div>
                            {selectedFlow === flow.id && (
                              <span className="ml-auto shrink-0 w-2 h-2 rounded-full bg-teal-500 mt-1.5" />
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
          {currentMessages.length > 0 && (
            <button
              onClick={handleClear}
              className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
              title="Clear conversation"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* ── Messages ───────────────────────────────────────────────────────── */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {currentMessages.length === 0 && !loading && (
          <div className="text-center py-10 px-4">
            <p className="text-3xl mb-2">{empty.icon}</p>
            <p className="text-sm font-semibold text-gray-800 mb-1">{empty.title}</p>
            <p className="text-xs text-gray-500 mb-5">{empty.subtitle}</p>
            {empty.examples.length > 0 && (
              <div className="text-left space-y-1.5">
                <p className="text-xs font-medium text-gray-600">Try asking:</p>
                {empty.examples.map((ex, i) => (
                  <button
                    key={i}
                    className="block w-full text-left text-xs text-gray-600 bg-gray-50 hover:bg-gray-100 rounded-lg px-3 py-2 transition-colors"
                    onClick={() => { setInput(ex); textareaRef.current?.focus(); }}
                  >
                    {ex}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {currentMessages.map((msg, i) => (
          <MessageBubble key={i} message={msg} onAddToCanvas={handleAddToCanvas} />
        ))}

        {/* Streaming in-progress bubble */}
        {loading && (
          <StreamingBubble streamText={streamingText} isStreaming={loading} />
        )}

        {/* Multi-action progress */}
        {executionProgress && (
          <div className="flex items-center gap-2 p-2 bg-blue-50 rounded-lg border border-blue-200">
            <Loader2 className="w-4 h-4 animate-spin text-blue-500 shrink-0" />
            <div className="flex-1">
              <p className="text-xs font-medium text-blue-800">{executionProgress.currentAction}</p>
              <div className="mt-1 h-1 bg-blue-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-blue-500 rounded-full transition-all duration-300"
                  style={{ width: `${(executionProgress.current / executionProgress.total) * 100}%` }}
                />
              </div>
            </div>
            <span className="text-[10px] text-blue-600 font-medium shrink-0">
              {executionProgress.current}/{executionProgress.total}
            </span>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 p-2 bg-red-50 border border-red-200 rounded-lg">
            <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-medium text-red-800">Error</p>
              <p className="text-xs text-red-600">{error}</p>
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* ── Context Chips ──────────────────────────────────────────────────── */}
      <ContextChips viewportCtx={viewportCtx} canvasContext={canvasContext} />

      {/* ── Input ──────────────────────────────────────────────────────────── */}
      <div className="p-3 border-t border-gray-200">
        <form onSubmit={handleSubmit}>
          <div className="relative border border-gray-200 rounded-2xl bg-gray-50 focus-within:border-gray-300 focus-within:bg-white transition-colors">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={e => {
                setInput(e.target.value);
                e.target.style.height = 'auto';
                e.target.style.height = Math.min(e.target.scrollHeight, 150) + 'px';
              }}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSubmit(e); }
              }}
              placeholder={
                mode === 'canvas'  ? 'Create charts, draw shapes, move or align elements...' :
                mode === 'unified' ? (FLOW_CONFIGS.find(f => f.id === selectedFlow)?.placeholder ?? 'Ask anything — why, what, overview...') :
                mode === 'ask'     ? 'Ask a question about your data...' :
                'Describe what you want...'
              }
              className="w-full px-4 py-3 pr-12 bg-transparent resize-none rounded-2xl focus:outline-none text-sm"
              rows={1}
              disabled={loading}
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="absolute right-2 bottom-2 p-2 rounded-full bg-gray-900 text-white hover:bg-gray-800 disabled:bg-gray-300 disabled:cursor-not-allowed transition-colors"
            >
              {loading
                ? <Loader2 className="w-4 h-4 animate-spin" />
                : <ArrowUp className="w-4 h-4" />
              }
            </button>
          </div>
          {loading && (
            <button
              type="button"
              onClick={() => { abortRef.current?.abort(); setLoading(false); setStreamingText(''); }}
              className="mt-1.5 w-full text-xs text-gray-400 hover:text-red-500 transition-colors"
            >
              Stop generating
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
