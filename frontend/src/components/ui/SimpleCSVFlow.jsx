import React, { useState, useRef, useCallback, useEffect } from 'react';
import { CheckCircle, Upload, Sparkles, AlertCircle, SkipForward, Loader2 } from 'lucide-react';
import WorkflowMetadataEditor from '../dataset/WorkflowMetadataEditor';
import DataQualityFixPanel, { postDatasetClean } from '../dataset/DataQualityFixPanel';
import ColumnQualityIssues from '../dataset/ColumnQualityIssues';
import DataQualitySummaryKpis, { countColumnsWithIssues } from '../dataset/DataQualitySummaryKpis';

const API = process.env.REACT_APP_API_URL || 'http://localhost:8000';

const STEPS = ['Upload', 'Clean', 'Analyse'];

function StepBar({ current }) {
  return (
    <div className="flex items-center gap-0 mb-5">
      {STEPS.map((label, idx) => {
        const done = idx < current;
        const active = idx === current;
        return (
          <React.Fragment key={label}>
            <div className="flex flex-col items-center" style={{ minWidth: 0 }}>
              <div
                className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: done ? '#2563EB' : active ? '#EFF6FF' : '#F3F4F6',
                  color: done ? '#fff' : active ? '#2563EB' : '#9CA3AF',
                  border: active ? '2px solid #2563EB' : done ? 'none' : '2px solid #E5E7EB',
                }}
              >
                {done ? <CheckCircle size={14} strokeWidth={2.5} /> : idx + 1}
              </div>
              <span className="text-xs mt-1" style={{ color: active ? '#2563EB' : done ? '#374151' : '#9CA3AF' }}>
                {label}
              </span>
            </div>
            {idx < STEPS.length - 1 && (
              <div
                className="flex-1 h-0.5 mb-5 mx-1"
                style={{ backgroundColor: idx < current ? '#2563EB' : '#E5E7EB' }}
              />
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}

/** Session-only quick upload for canvas (not saved to Data Library). */
export default function SimpleCSVFlow({
  apiKey,
  selectedModel,
  gemmaModel,
  updateTokenUsage,
  onDone,
  showToast,
  onDatasetAdded,
  onDatasetMetaUpdated,
}) {
  const [step, setStep] = useState(0);           // 0=Upload 1=Clean 2=Analyse
  const [done, setDone] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [quality, setQuality] = useState(null);
  const [qualityLoading, setQualityLoading] = useState(false);
  const [analysis, setAnalysis] = useState(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisError, setAnalysisError] = useState(null);
  const [reviewPhase, setReviewPhase] = useState(false);
  const [datasetMeta, setDatasetMeta] = useState(null);
  const fileInputRef = useRef(null);

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(`${API}/upload`, { method: 'POST', body: fd });
      if (!res.ok) throw new Error(`Upload failed: ${res.statusText}`);
      const meta = await res.json();
      setDatasetMeta(meta);
      setReviewPhase(false);
      setAnalysis(null);
      if (onDatasetAdded) onDatasetAdded(meta, file.name);
      await loadQuality(meta.dataset_id);
      setStep(1);
    } catch (err) {
      showToast?.(err.message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const loadQuality = async (id) => {
    setQualityLoading(true);
    try {
      const res = await fetch(`${API}/dataset-quality/${id}`);
      if (res.ok) {
        const data = await res.json();
        setQuality(data);
      }
    } catch (_) { /* optional endpoint — silently ignore */ }
    setQualityLoading(false);
  };

  const handleCleanApply = useCallback(async (body) => {
    const id = datasetMeta?.dataset_id;
    if (!id) return;
    setCleaning(true);
    try {
      const out = await postDatasetClean(id, body);
      if (out.quality) setQuality(out.quality);
      setDatasetMeta((m) =>
        m
          ? {
              ...m,
              rows: out.rows ?? m.rows,
              dimensions: out.dimensions ?? m.dimensions,
              measures: out.measures ?? m.measures,
            }
          : m
      );
      onDatasetMetaUpdated?.(id, {
        rows: out.rows,
        dimensions: out.dimensions,
        measures: out.measures,
      });
      showToast?.('Fixes applied', 'success');
    } catch (err) {
      showToast?.(err.message || 'Clean failed', 'error');
    } finally {
      setCleaning(false);
    }
  }, [datasetMeta?.dataset_id, onDatasetMetaUpdated, showToast]);

  const fixCategories = quality?.fix_categories || [];
  const [fixSelected, setFixSelected] = useState({});

  useEffect(() => {
    if (!quality?.fix_categories?.length) return;
    const m = {};
    quality.fix_categories.forEach((c) => {
      m[c.id] = c.default_selected !== false;
    });
    setFixSelected(m);
  }, [quality?.dataset_id, quality?.quality_score, quality?.rows, quality?.fix_categories?.length]);

  const colAffectedCsv = countColumnsWithIssues(quality?.column_stats);
  const totalColsCsv = quality?.columns ?? (quality?.column_stats || []).length ?? 0;

  const runApplyFixesCsv = async () => {
    const fixes = fixCategories.filter((c) => fixSelected[c.id]).map((c) => c.id);
    if (fixes.length === 0) {
      showToast?.('Select at least one fix to apply.', 'error');
      return;
    }
    await handleCleanApply({ fixes, drop_duplicates: fixes.includes('dedupe') });
  };

  const handleAdvanceToAnalyse = () => setStep(2);

  const handleAnalyse = async () => {
    if (!datasetMeta?.dataset_id) return;
    setAnalysisLoading(true);
    setAnalysisError(null);
    try {
      const res = await fetch(`${API}/analyze-dataset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataset_id: datasetMeta.dataset_id,
          api_key: apiKey || undefined,
          model: selectedModel,
          gemma_model: gemmaModel || undefined,
        }),
      });
      if (!res.ok) throw new Error(`Analysis failed: ${res.statusText}`);
      const data = await res.json();
      setAnalysis(data.analysis);
      if (data.analysis?.token_usage) updateTokenUsage?.(data.analysis.token_usage);
      setReviewPhase(true);
    } catch (err) {
      setAnalysisError(err.message);
    } finally {
      setAnalysisLoading(false);
    }
  };

  const finishFlow = () => {
    showToast?.('Dataset ready', 'success');
    setDone(true);
    setTimeout(() => onDone?.(), 800);
  };

  const finishWithMetadata = async () => {
    if (!datasetMeta?.dataset_id || !analysis) {
      finishFlow();
      return;
    }
    try {
      const colDescs = {};
      (analysis.columns || []).forEach((c) => {
        colDescs[c.name] = c.description || '';
      });
      await fetch(`${API}/save-dataset-metadata`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataset_id: datasetMeta.dataset_id,
          dataset_summary: analysis.dataset_summary || '',
          column_descriptions: colDescs,
        }),
      });
    } catch (_) {
      /* non-fatal */
    }
    finishFlow();
  };

  if (done) {
    return (
      <div className="flex flex-col items-center justify-center py-10 gap-3">
        <div className="w-12 h-12 rounded-full flex items-center justify-center" style={{ backgroundColor: '#D1FAE5' }}>
          <CheckCircle size={24} style={{ color: '#059669' }} />
        </div>
        <p className="text-sm font-semibold text-gray-800">Dataset added to canvas</p>
      </div>
    );
  }

  return (
    <div>
      <StepBar current={step} />

      {step === 0 && (
        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xlsx,.xls"
            className="hidden"
            onChange={handleFileChange}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="w-full flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed py-10 transition-colors"
            style={{ borderColor: '#D1D5DB' }}
            onMouseOver={e => { if (!uploading) e.currentTarget.style.borderColor = '#2563EB'; }}
            onMouseOut={e => e.currentTarget.style.borderColor = '#D1D5DB'}
          >
            {uploading ? (
              <>
                <div className="w-8 h-8 rounded-full border-2 border-blue-500 border-t-transparent animate-spin" />
                <span className="text-sm text-blue-600">Uploading…</span>
              </>
            ) : (
              <>
                <div className="w-10 h-10 rounded-full flex items-center justify-center" style={{ backgroundColor: '#EFF6FF' }}>
                  <Upload size={18} style={{ color: '#2563EB' }} />
                </div>
                <div className="text-center">
                  <p className="text-sm font-medium text-gray-700">Click to choose a file</p>
                  <p className="text-xs text-gray-400 mt-0.5">CSV, XLSX supported</p>
                </div>
              </>
            )}
          </button>
        </div>
      )}

      {step === 1 && (
        <div className="flex flex-col gap-3">
          <div className="rounded-xl border border-gray-200 bg-gray-50 p-4">
            <p className="text-sm font-semibold text-gray-800 mb-3">Data Quality</p>
            {qualityLoading ? (
              <div className="flex items-center gap-2 text-sm text-gray-500">
                <div className="w-4 h-4 border-2 border-gray-300 border-t-blue-500 rounded-full animate-spin" />
                Checking quality…
              </div>
            ) : quality ? (
              <div className="space-y-3 text-sm">
                <div className="flex justify-between text-gray-700">
                  <span>Rows</span>
                  <span className="font-medium">{quality.rows?.toLocaleString() ?? datasetMeta?.rows?.toLocaleString() ?? '—'}</span>
                </div>
                <div className="flex justify-between text-gray-700">
                  <span>Columns</span>
                  <span className="font-medium">{quality.columns ?? '—'}</span>
                </div>

                {quality.fix_categories?.length > 0 ? (
                  <>
                    <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 rounded-xl border border-gray-200 bg-gradient-to-br from-orange-50/80 to-white px-3 py-3">
                      <div>
                        <p className="text-[11px] font-semibold text-gray-500 uppercase tracking-wide">Quality score</p>
                        <p className="text-3xl font-bold text-orange-900 tabular-nums leading-none mt-1">
                          {quality.quality_score != null ? `${Number(quality.quality_score).toFixed(1)}%` : '—'}
                        </p>
                        <p className="text-sm text-gray-600 mt-2">
                          <span className="font-semibold tabular-nums">{colAffectedCsv}</span>
                          <span className="text-gray-500"> of </span>
                          <span className="font-semibold tabular-nums">{totalColsCsv}</span>
                          <span> columns need attention</span>
                        </p>
                        {(quality.duplicate_rows ?? 0) > 0 ? (
                          <p className="text-xs text-amber-800 mt-1">
                            {quality.duplicate_rows.toLocaleString()} duplicate rows in sample
                          </p>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={runApplyFixesCsv}
                          disabled={qualityLoading || cleaning}
                          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50"
                        >
                          {cleaning ? <Loader2 size={14} className="animate-spin" /> : null}
                          Apply fix
                        </button>
                        <button
                          type="button"
                          onClick={() => showToast?.('No fixes applied — continue when you are ready.', 'info')}
                          disabled={cleaning}
                          className="px-4 py-2 rounded-lg text-sm font-semibold border-2 border-gray-300 text-gray-800 bg-white hover:bg-gray-50 disabled:opacity-50"
                        >
                          Skip
                        </button>
                      </div>
                    </div>
                    <DataQualityFixPanel
                      quality={quality}
                      disabled={qualityLoading}
                      cleaning={cleaning}
                      showToast={showToast}
                      showBanner={false}
                      showIntroHint={false}
                      horizontalCards
                      hideActions
                      selected={fixSelected}
                      onSelectedChange={setFixSelected}
                      onApply={handleCleanApply}
                      onSkip={() => showToast?.('Continuing with current data — no fixes applied.', 'info')}
                    />
                    {quality.column_stats?.length > 0 && (
                      <ColumnQualityIssues columnStats={quality.column_stats} />
                    )}
                  </>
                ) : (
                  <>
                    <DataQualitySummaryKpis quality={quality} />
                    {(quality.issues?.length ?? 0) > 0 && countColumnsWithIssues(quality.column_stats) === 0 && (
                      <div className="flex items-center gap-1.5 text-amber-700 bg-amber-50 rounded-lg px-3 py-2 text-xs">
                        <AlertCircle size={13} />
                        {quality.issues.length} column warning(s)
                      </div>
                    )}
                    {quality.column_stats?.length > 0 && (
                      <ColumnQualityIssues columnStats={quality.column_stats} />
                    )}
                    {quality.duplicate_rows > 0 && (
                      <div className="flex items-center gap-1.5 text-amber-700 bg-amber-50 rounded-lg px-3 py-2 text-xs">
                        <AlertCircle size={13} />
                        {quality.duplicate_rows.toLocaleString()} duplicate rows detected
                      </div>
                    )}
                    {quality.duplicate_rows === 0 && (quality.issues?.length ?? 0) === 0 && countColumnsWithIssues(quality.column_stats) === 0 && (
                      <div className="flex items-center gap-1.5 text-green-700 bg-green-50 rounded-lg px-3 py-2 text-xs">
                        <CheckCircle size={13} />
                        No quality issues detected
                      </div>
                    )}
                  </>
                )}
              </div>
            ) : (
              <div className="flex justify-between text-sm text-gray-700">
                <span>Rows</span>
                <span className="font-medium">{datasetMeta?.rows?.toLocaleString() ?? '—'}</span>
              </div>
            )}
          </div>
          <button
            onClick={handleAdvanceToAnalyse}
            disabled={cleaning}
            className="w-full py-2.5 rounded-lg text-sm font-semibold text-white transition-colors disabled:opacity-50"
            style={{ backgroundColor: '#2563EB' }}
          >
            Looks good — Continue
          </button>
        </div>
      )}

      {step === 2 && reviewPhase && analysis && (
        <div className="flex flex-col gap-3">
          <div className="rounded-xl border border-gray-200 bg-white p-4">
            <p className="text-sm font-semibold text-gray-800 mb-1">Review descriptions</p>
            <p className="text-xs text-gray-500 mb-3">
              Edit the AI-generated summary and column text, then add the dataset to the canvas.
            </p>
            <WorkflowMetadataEditor
              analysis={analysis}
              onChange={setAnalysis}
            />
          </div>
          <button
            type="button"
            onClick={finishWithMetadata}
            className="w-full py-2.5 rounded-lg text-sm font-semibold text-white flex items-center justify-center gap-2 transition-colors"
            style={{ backgroundColor: '#059669' }}
          >
            <CheckCircle size={15} />
            Done — add to canvas
          </button>
          <button
            type="button"
            onClick={finishFlow}
            className="w-full py-2 rounded-lg text-sm font-medium text-gray-600"
          >
            Skip review — add to canvas
          </button>
        </div>
      )}

      {step === 2 && !reviewPhase && (
        <div className="flex flex-col gap-3">
          <div className="rounded-xl border border-blue-100 bg-gradient-to-r from-blue-50 to-indigo-50 p-4 text-center">
            <Sparkles size={22} className="mx-auto mb-2 text-blue-500" />
            <p className="text-sm font-semibold text-gray-800 mb-1">AI Dataset Analysis</p>
            <p className="text-xs text-gray-500">
              Get column descriptions and dataset context to power chart suggestions.
            </p>
          </div>

          {analysisError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {analysisError}
            </div>
          )}

          <button
            onClick={handleAnalyse}
            disabled={analysisLoading || !apiKey}
            className="w-full py-2.5 rounded-lg text-sm font-semibold text-white flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            style={{ backgroundColor: '#2563EB' }}
          >
            {analysisLoading ? (
              <>
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                Analysing…
              </>
            ) : (
              <>
                <Sparkles size={15} />
                {apiKey ? 'Analyse with AI' : 'No API key configured'}
              </>
            )}
          </button>

          <button
            type="button"
            onClick={finishFlow}
            disabled={analysisLoading}
            className="w-full py-2 rounded-lg text-sm font-medium flex items-center justify-center gap-1.5 transition-colors"
            style={{ color: '#6B7280', backgroundColor: '#F9FAFB', border: '1px solid #E5E7EB' }}
          >
            <SkipForward size={14} />
            Skip AI analysis
          </button>

          {!apiKey && (
            <p className="text-xs text-center text-gray-400">
              Configure your Gemini API key in Settings to enable AI analysis.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
