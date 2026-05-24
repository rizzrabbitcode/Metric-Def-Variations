import React, { useEffect, useRef, useState, useCallback } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { Edit2, Trash2 } from 'lucide-react';
import { useConfig } from '../../contexts/ConfigContext';

const API = process.env.REACT_APP_API_URL || 'http://localhost:8000';

const FORMAT_OPTIONS = ['number', 'currency', 'percentage', 'decimal'];

const FORMAT_LABELS = {
  number: 'Number',
  currency: 'Currency',
  percentage: 'Percentage',
  decimal: 'Decimal',
};

const FORMAT_SYMBOLS = {
  number: '#',
  currency: '$',
  percentage: '%',
  decimal: '.0',
};

function SourceBadge({ source }) {
  return (
    <span
      style={{
        fontSize: '10px',
        fontWeight: 600,
        padding: '2px 6px',
        borderRadius: '10px',
        background: source === 'user' ? '#2563eb22' : '#6b728022',
        color: source === 'user' ? '#2563eb' : '#6b7280',
        letterSpacing: '0.02em',
        flexShrink: 0,
      }}
    >
      {source === 'user' ? 'Custom' : 'AI'}
    </span>
  );
}

function AdherenceBadge({ status, canonicalValue }) {
  if (!status) return null;
  const isVerified = status === 'verified';
  return (
    <span
      title={
        isVerified
          ? `Verified: AI result matches the canonical formula value (${canonicalValue})`
          : `Review: AI result may differ from canonical value (${canonicalValue})`
      }
      style={{
        fontSize: '10px',
        fontWeight: 600,
        padding: '2px 7px',
        borderRadius: '10px',
        background: isVerified ? '#16a34a22' : '#d9770622',
        color: isVerified ? '#16a34a' : '#d97706',
        cursor: 'help',
        flexShrink: 0,
      }}
    >
      {isVerified ? '✓ Verified' : '⚠ Review'}
    </span>
  );
}

function MetricCard({
  metric,
  columns,
  datasetId,
  onUpdate,
  onDelete,
  isNew,
}) {
  const [mode, setMode] = useState(isNew ? 'edit' : 'view');
  const [validating, setValidating] = useState(false);
  const [validationError, setValidationError] = useState('');
  const debounceRef = useRef(null);
  const textareaRef = useRef(null);

  const numericCols = columns.filter(
    (c) => c.col_type === 'measure' || ['int64', 'float64', 'int32', 'float32', 'int', 'float'].includes(c.type)
  );

  const validate = useCallback(
    async (expr) => {
      if (!datasetId || !expr.trim()) {
        setValidationError('');
        return;
      }
      setValidating(true);
      try {
        const res = await fetch(`${API}/expression/validate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ expression: expr, dataset_id: datasetId }),
        });
        const data = await res.json();
        if (!data.valid) {
          setValidationError(data.errors?.join('; ') || 'Invalid expression');
        } else {
          setValidationError('');
        }
      } catch {
        setValidationError('');
      } finally {
        setValidating(false);
      }
    },
    [datasetId]
  );

  const handleExpressionChange = (val) => {
    onUpdate({ expression: val });
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => validate(val), 400);
  };

  const insertAtCursor = (text) => {
    const el = textareaRef.current;
    if (!el) {
      onUpdate({ expression: metric.expression + text });
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const newVal =
      metric.expression.slice(0, start) + text + metric.expression.slice(end);
    onUpdate({ expression: newVal });
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(start + text.length, start + text.length);
    }, 0);
  };

  /* ── VIEW MODE ─────────────────────────────────────────────────────── */
  if (mode === 'view') {
    return (
      <div
        style={{
          borderBottom: '1px solid #F3F4F6',
          paddingBottom: 14,
          marginBottom: 14,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        }}
      >
        {/* Top row: name + format badge + badges + actions */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span
            style={{
              flex: 1,
              fontSize: 14,
              fontWeight: 700,
              color: '#111827',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {metric.name || 'Untitled Metric'}
          </span>

          {/* Format type badge — inline with name on the right */}
          <span
            style={{
              fontSize: 11,
              fontWeight: 500,
              padding: '2px 8px',
              borderRadius: 6,
              background: '#F3F4F6',
              color: '#6B7280',
              border: '1px solid #E5E7EB',
              flexShrink: 0,
            }}
          >
            {FORMAT_SYMBOLS[metric.format] || '#'} {FORMAT_LABELS[metric.format] || metric.format}
          </span>

          <SourceBadge source={metric.source} />
          {metric.adherence?.status && (
            <AdherenceBadge
              status={metric.adherence.status}
              canonicalValue={metric.adherence.canonicalValue}
            />
          )}

          {/* Ghost pencil edit */}
          <button
            onClick={() => setMode('edit')}
            title="Edit metric"
            style={{
              display: 'flex',
              alignItems: 'center',
              padding: 4,
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              color: '#9CA3AF',
              borderRadius: 5,
              opacity: 0.5,
              transition: 'opacity 0.15s, color 0.15s',
            }}
            onMouseOver={e => { e.currentTarget.style.opacity = '1'; e.currentTarget.style.color = '#2563EB'; }}
            onMouseOut={e => { e.currentTarget.style.opacity = '0.5'; e.currentTarget.style.color = '#9CA3AF'; }}
          >
            <Edit2 size={13} />
          </button>

          {/* Trash delete */}
          <button
            onClick={onDelete}
            title="Delete metric"
            style={{
              display: 'flex',
              alignItems: 'center',
              padding: 4,
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              color: '#9CA3AF',
              borderRadius: 5,
              opacity: 0.5,
              transition: 'opacity 0.15s, color 0.15s',
            }}
            onMouseOver={e => { e.currentTarget.style.opacity = '1'; e.currentTarget.style.color = '#EF4444'; }}
            onMouseOut={e => { e.currentTarget.style.opacity = '0.5'; e.currentTarget.style.color = '#9CA3AF'; }}
          >
            <Trash2 size={13} />
          </button>
        </div>

        {/* Expression — plain monospace text, no background or border */}
        <p
          style={{
            margin: 0,
            fontFamily: 'monospace',
            fontSize: 12,
            color: '#374151',
            wordBreak: 'break-all',
            lineHeight: 1.5,
          }}
        >
          {metric.expression || <span style={{ color: '#D1D5DB', fontStyle: 'italic' }}>No expression defined</span>}
        </p>

        {/* Description */}
        {metric.description && (
          <p
            style={{
              margin: 0,
              fontSize: 12,
              color: '#9CA3AF',
              lineHeight: 1.5,
            }}
          >
            {metric.description}
          </p>
        )}
      </div>
    );
  }

  /* ── EDIT MODE ─────────────────────────────────────────────────────── */
  return (
    <div
      style={{
        background: '#fff',
        border: '1px solid #6366f133',
        borderRadius: '10px',
        padding: '14px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        boxShadow: '0 1px 6px rgba(99,102,241,0.08)',
      }}
    >
      {/* Row 1: name + badges + done + delete */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <input
          value={metric.name}
          onChange={(e) => onUpdate({ name: e.target.value })}
          placeholder="Metric name"
          style={{
            flex: 1,
            fontSize: '14px',
            fontWeight: 600,
            border: 'none',
            outline: 'none',
            background: 'transparent',
            color: '#111827',
          }}
        />
        <SourceBadge source={metric.source} />
        <select
          value={metric.format}
          onChange={(e) => onUpdate({ format: e.target.value })}
          style={{
            fontSize: '11px',
            border: '1px solid #d1d5db',
            borderRadius: '6px',
            padding: '2px 6px',
            background: '#f9fafb',
            color: '#374151',
            cursor: 'pointer',
          }}
        >
          {FORMAT_OPTIONS.map((f) => (
            <option key={f} value={f}>{FORMAT_LABELS[f]}</option>
          ))}
        </select>

        {/* Done button */}
        <button
          onClick={() => setMode('view')}
          title="Done editing"
          style={{
            fontSize: '11px',
            fontWeight: 600,
            padding: '3px 10px',
            borderRadius: '6px',
            border: '1px solid #6366f1',
            background: '#6366f1',
            color: '#fff',
            cursor: 'pointer',
          }}
        >
          Done
        </button>

        <button
          onClick={onDelete}
          title="Delete metric"
          style={{
            display: 'flex',
            alignItems: 'center',
            padding: 4,
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            color: '#9CA3AF',
            borderRadius: 5,
            opacity: 0.5,
            transition: 'opacity 0.15s, color 0.15s',
          }}
          onMouseOver={e => { e.currentTarget.style.opacity = '1'; e.currentTarget.style.color = '#EF4444'; }}
          onMouseOut={e => { e.currentTarget.style.opacity = '0.5'; e.currentTarget.style.color = '#9CA3AF'; }}
        >
          <Trash2 size={13} />
        </button>
      </div>

      {/* Row 2: Formula */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <div
          style={{
            position: 'relative',
            border: `1px solid ${validationError ? '#ef4444' : '#d1d5db'}`,
            borderRadius: '7px',
            background: '#f9fafb',
          }}
        >
          <textarea
            ref={textareaRef}
            value={metric.expression}
            onChange={(e) => handleExpressionChange(e.target.value)}
            placeholder="e.g. (SUM(likes) + SUM(comments)) / SUM(reach)"
            rows={2}
            style={{
              width: '100%',
              boxSizing: 'border-box',
              fontFamily: 'monospace',
              fontSize: '13px',
              border: 'none',
              outline: 'none',
              background: 'transparent',
              padding: '8px 10px',
              resize: 'vertical',
              color: '#1f2937',
            }}
          />
          {validating && (
            <span
              style={{
                position: 'absolute',
                right: 8,
                bottom: 6,
                fontSize: '10px',
                color: '#9ca3af',
              }}
            >
              checking…
            </span>
          )}
        </div>

        {validationError && (
          <div style={{ fontSize: '11px', color: '#ef4444' }}>⚠ {validationError}</div>
        )}

        {/* Syntax hint */}
        <div style={{ fontSize: '10px', color: '#9ca3af', letterSpacing: '0.03em' }}>
          Aggregations:{' '}
          {['SUM', 'AVG', 'MIN', 'MAX', 'COUNT', 'COUNT(*)'].map((fn) => (
            <code
              key={fn}
              onClick={() => insertAtCursor(fn === 'COUNT(*)' ? 'COUNT(*)' : `${fn}(`)}
              style={{
                marginRight: '6px',
                cursor: 'pointer',
                background: '#f3f4f6',
                padding: '1px 4px',
                borderRadius: '3px',
                fontFamily: 'monospace',
                color: '#374151',
              }}
              title={`Insert ${fn}`}
            >
              {fn}
            </code>
          ))}
        </div>

        {/* Column chips */}
        {numericCols.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
            {numericCols.slice(0, 20).map((col) => (
              <button
                key={col.name}
                onClick={() => insertAtCursor(`SUM(${col.name})`)}
                title={`Insert SUM(${col.name})`}
                style={{
                  fontSize: '11px',
                  padding: '2px 7px',
                  borderRadius: '999px',
                  border: '1px solid #d1d5db',
                  background: '#f3f4f6',
                  color: '#374151',
                  cursor: 'pointer',
                  fontFamily: 'monospace',
                }}
              >
                {col.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Row 3: Description */}
      <input
        value={metric.description}
        onChange={(e) => onUpdate({ description: e.target.value })}
        placeholder="Description (optional)"
        style={{
          fontSize: '12px',
          color: '#6b7280',
          border: 'none',
          borderBottom: '1px dashed #e5e7eb',
          outline: 'none',
          background: 'transparent',
          padding: '2px 0',
          width: '100%',
        }}
      />
    </div>
  );
}

export default function MetricsPanel({ schemaId, datasetId, columns = [] }) {
  const { apiKey, gemmaModel, updateTokenUsage } = useConfig();
  const [metrics, setMetrics] = useState([]);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [toast, setToast] = useState('');

  // AI add metric input state
  const [showAddPanel, setShowAddPanel] = useState(false);
  const [aiInput, setAiInput] = useState('');
  const [aiGenerating, setAiGenerating] = useState(false);
  const aiInputRef = useRef(null);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3000);
  };

  useEffect(() => {
    if (!schemaId) return;
    setLoading(true);
    fetch(`${API}/schemas/${schemaId}/metrics`)
      .then((r) => r.json())
      .then((data) => setMetrics(data.metrics || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [schemaId]);

  // Focus the AI input when the panel opens
  useEffect(() => {
    if (showAddPanel && aiInputRef.current) {
      aiInputRef.current.focus();
    }
  }, [showAddPanel]);

  const handleAutoGenerate = async () => {
    if (!schemaId) return;
    setGenerating(true);
    try {
      const res = await fetch(`${API}/schemas/${schemaId}/metrics/auto-generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_key: apiKey, gemma_model: gemmaModel }),
      });
      const data = await res.json();
      if (res.ok) {
        setMetrics(data.metrics || []);
        showToast(`Generated ${(data.metrics || []).length} metrics`);
        if (data.token_usage) updateTokenUsage(data.token_usage);
      } else {
        showToast(data.detail || 'Auto-generate failed');
      }
    } catch (e) {
      showToast(e.message);
    } finally {
      setGenerating(false);
    }
  };

  const handleSave = async () => {
    if (!schemaId) return;
    setSaving(true);
    setSaved(false);
    try {
      const res = await fetch(`${API}/schemas/${schemaId}/metrics`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ metrics }),
      });
      if (res.ok) {
        setSaved(true);
        showToast('Metrics saved');
        setTimeout(() => setSaved(false), 2000);
      } else {
        const d = await res.json();
        showToast(d.detail || 'Save failed');
      }
    } catch (e) {
      showToast(e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleAddManual = () => {
    setMetrics((prev) => [
      {
        id: uuidv4(),
        name: 'New Metric',
        expression: '',
        description: '',
        format: 'number',
        source: 'user',
        isNew: true,
      },
      ...prev,
    ]);
    setShowAddPanel(false);
    setAiInput('');
  };

  const handleAiGenerate = async () => {
    if (!schemaId || !aiInput.trim()) return;
    setAiGenerating(true);
    try {
      const res = await fetch(`${API}/schemas/${schemaId}/metrics/auto-generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_key: apiKey,
          gemma_model: gemmaModel,
          description: aiInput.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.metrics?.length > 0) {
        const first = { ...data.metrics[0], id: uuidv4(), isNew: true };
        setMetrics((prev) => [first, ...prev]);
        showToast(`Added "${first.name}"`);
        if (data.token_usage) updateTokenUsage(data.token_usage);
        setShowAddPanel(false);
        setAiInput('');
      } else {
        showToast(data.detail || 'Could not generate metric');
      }
    } catch (e) {
      showToast(e.message);
    } finally {
      setAiGenerating(false);
    }
  };

  const handleUpdateMetric = (id, patch) => {
    setMetrics((prev) =>
      prev.map((m) => (m.id === id ? { ...m, ...patch } : m))
    );
  };

  const handleDeleteMetric = (id) => {
    setMetrics((prev) => prev.filter((m) => m.id !== id));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '4px 0' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
        <h3
          style={{
            margin: 0,
            fontSize: '15px',
            fontWeight: 700,
            color: '#111827',
            flex: 1,
          }}
        >
          Business Metrics
        </h3>
        <button
          onClick={handleAutoGenerate}
          disabled={generating || !schemaId}
          style={{
            fontSize: '12px',
            padding: '5px 13px',
            borderRadius: '7px',
            border: '1px solid #6366f1',
            background: generating ? '#f3f4f6' : '#6366f1',
            color: generating ? '#6b7280' : '#fff',
            cursor: generating ? 'not-allowed' : 'pointer',
            fontWeight: 600,
          }}
        >
          {generating ? 'Generating…' : '✦ Auto-generate'}
        </button>
        <button
          onClick={() => {
            setShowAddPanel((v) => !v);
            setAiInput('');
          }}
          style={{
            fontSize: '12px',
            padding: '5px 13px',
            borderRadius: '7px',
            border: showAddPanel ? '1px solid #6366f1' : '1px solid #d1d5db',
            background: showAddPanel ? '#eef2ff' : '#f9fafb',
            color: showAddPanel ? '#6366f1' : '#374151',
            cursor: 'pointer',
            fontWeight: 600,
          }}
        >
          + Add Metric
        </button>
        {metrics.length > 0 && (
          <button
            onClick={handleSave}
            disabled={saving}
            style={{
              fontSize: '12px',
              padding: '5px 13px',
              borderRadius: '7px',
              border: '1px solid #16a34a',
              background: saved ? '#16a34a' : '#f9fafb',
              color: saved ? '#fff' : '#16a34a',
              cursor: saving ? 'not-allowed' : 'pointer',
              fontWeight: 600,
              transition: 'all 0.2s',
            }}
          >
            {saving ? 'Saving…' : saved ? '✓ Saved' : 'Save'}
          </button>
        )}
      </div>

      {/* AI Add Metric Panel */}
      {showAddPanel && (
        <div
          style={{
            background: '#fafafa',
            border: '1px solid #e0e7ff',
            borderRadius: '10px',
            padding: '12px 14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <div style={{ fontSize: '12px', fontWeight: 600, color: '#6366f1' }}>
            ✦ Describe your metric and let AI write the expression
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <input
              ref={aiInputRef}
              value={aiInput}
              onChange={(e) => setAiInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && aiInput.trim()) handleAiGenerate();
                if (e.key === 'Escape') { setShowAddPanel(false); setAiInput(''); }
              }}
              placeholder="e.g. Total shipping cost as % of declared value"
              style={{
                flex: 1,
                fontSize: '13px',
                padding: '7px 10px',
                border: '1px solid #d1d5db',
                borderRadius: '7px',
                outline: 'none',
                color: '#111827',
                background: '#fff',
              }}
            />
            <button
              onClick={handleAiGenerate}
              disabled={aiGenerating || !aiInput.trim() || !schemaId}
              style={{
                fontSize: '12px',
                fontWeight: 600,
                padding: '7px 14px',
                borderRadius: '7px',
                border: '1px solid #6366f1',
                background: aiGenerating || !aiInput.trim() ? '#f3f4f6' : '#6366f1',
                color: aiGenerating || !aiInput.trim() ? '#9ca3af' : '#fff',
                cursor: aiGenerating || !aiInput.trim() ? 'not-allowed' : 'pointer',
                flexShrink: 0,
              }}
            >
              {aiGenerating ? 'Generating…' : '✦ Generate'}
            </button>
            <button
              onClick={handleAddManual}
              style={{
                fontSize: '12px',
                fontWeight: 600,
                padding: '7px 14px',
                borderRadius: '7px',
                border: '1px solid #d1d5db',
                background: '#fff',
                color: '#374151',
                cursor: 'pointer',
                flexShrink: 0,
              }}
            >
              Manual
            </button>
            <button
              onClick={() => { setShowAddPanel(false); setAiInput(''); }}
              title="Close"
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                color: '#9ca3af',
                fontSize: '18px',
                lineHeight: 1,
                padding: '0 2px',
                flexShrink: 0,
              }}
            >
              ×
            </button>
          </div>
          <div style={{ fontSize: '11px', color: '#9ca3af' }}>
            Press <kbd style={{ background: '#f3f4f6', border: '1px solid #e5e7eb', borderRadius: '3px', padding: '1px 4px', fontSize: '10px' }}>Enter</kbd> to generate · <kbd style={{ background: '#f3f4f6', border: '1px solid #e5e7eb', borderRadius: '3px', padding: '1px 4px', fontSize: '10px' }}>Esc</kbd> to close
          </div>
        </div>
      )}

      {/* Metrics description */}
      <p style={{ margin: 0, fontSize: '12px', color: '#6b7280', lineHeight: 1.5 }}>
        Define reusable business metrics using SQL aggregate expressions (
        <code style={{ fontFamily: 'monospace', background: '#f3f4f6', padding: '1px 4px', borderRadius: '3px' }}>SUM</code>,{' '}
        <code style={{ fontFamily: 'monospace', background: '#f3f4f6', padding: '1px 4px', borderRadius: '3px' }}>AVG</code>,{' '}
        <code style={{ fontFamily: 'monospace', background: '#f3f4f6', padding: '1px 4px', borderRadius: '3px' }}>MIN</code>,{' '}
        <code style={{ fontFamily: 'monospace', background: '#f3f4f6', padding: '1px 4px', borderRadius: '3px' }}>MAX</code>,{' '}
        <code style={{ fontFamily: 'monospace', background: '#f3f4f6', padding: '1px 4px', borderRadius: '3px' }}>COUNT</code>
        ). The AI agent will automatically use these formulas when answering queries.
      </p>

      {/* Loading state */}
      {loading && (
        <div style={{ textAlign: 'center', color: '#9ca3af', fontSize: '13px', padding: '20px 0' }}>
          Loading metrics…
        </div>
      )}

      {/* Empty state */}
      {!loading && metrics.length === 0 && (
        <div
          style={{
            textAlign: 'center',
            color: '#9ca3af',
            fontSize: '13px',
            padding: '32px 20px',
            border: '1px dashed #d1d5db',
            borderRadius: '10px',
            background: '#fafafa',
          }}
        >
          <div style={{ fontSize: '28px', marginBottom: '8px' }}>📐</div>
          <div style={{ fontWeight: 600, color: '#6b7280', marginBottom: '4px' }}>No metrics defined yet</div>
          <div>Click <strong>Auto-generate</strong> to extract metrics from your dataset, or <strong>Add Metric</strong> to define one manually.</div>
        </div>
      )}

      {/* Metric cards */}
      {metrics.map((metric) => (
        <MetricCard
          key={metric.id}
          metric={metric}
          columns={columns}
          datasetId={datasetId}
          onUpdate={(patch) => handleUpdateMetric(metric.id, patch)}
          onDelete={() => handleDeleteMetric(metric.id)}
          isNew={metric.isNew}
        />
      ))}

      {/* Toast */}
      {toast && (
        <div
          style={{
            position: 'fixed',
            bottom: '24px',
            right: '24px',
            background: '#1f2937',
            color: '#fff',
            padding: '10px 18px',
            borderRadius: '8px',
            fontSize: '13px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.2)',
            zIndex: 9999,
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}
