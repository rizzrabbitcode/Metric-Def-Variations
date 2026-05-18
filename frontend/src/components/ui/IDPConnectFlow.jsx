import React, { useState } from 'react';
import {
  Globe,
  Search,
  CheckCircle,
  AlertCircle,
  Loader2,
  ChevronRight,
  Database,
  Calendar,
  MapPin,
  BarChart2,
  ExternalLink,
} from 'lucide-react';

const API = process.env.REACT_APP_API_URL || 'http://localhost:8000';

const STEPS = ['Connect', 'Import'];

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
                  backgroundColor: done ? '#059669' : active ? '#ECFDF5' : '#F3F4F6',
                  color: done ? '#fff' : active ? '#059669' : '#9CA3AF',
                  border: active ? '2px solid #059669' : done ? 'none' : '2px solid #E5E7EB',
                }}
              >
                {done ? <CheckCircle size={14} strokeWidth={2.5} /> : idx + 1}
              </div>
              <span className="text-xs mt-1" style={{ color: active ? '#059669' : done ? '#374151' : '#9CA3AF' }}>
                {label}
              </span>
            </div>
            {idx < STEPS.length - 1 && (
              <div
                className="flex-1 h-0.5 mb-5 mx-1"
                style={{ backgroundColor: idx < current ? '#059669' : '#E5E7EB' }}
              />
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}

function TierBadge({ tier }) {
  if (!tier || tier === 'pandas' || tier === 'unknown') return null;
  return (
    <span
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium"
      style={{ backgroundColor: '#FEF3C7', color: '#92400E' }}
    >
      <AlertCircle size={11} />
      {tier === 'duckdb' ? 'Large dataset' : 'Very large dataset'}
    </span>
  );
}

function MetaChip({ icon: Icon, label }) {
  if (!label) return null;
  return (
    <div className="flex items-center gap-1.5 text-xs text-gray-500">
      <Icon size={12} style={{ color: '#9CA3AF' }} />
      <span>{label}</span>
    </div>
  );
}

function PreviewCard({ preview }) {
  const isTier1 = preview.tier === 'pandas' || preview.tier === 'unknown';
  const sizeMb = preview.size_mb != null ? `${preview.size_mb} MB` : null;
  const rows = preview.row_count != null
    ? preview.row_count.toLocaleString() + ' rows'
    : null;
  const cols = preview.columns_preview?.length
    ? `${preview.columns_preview.length} columns`
    : null;

  return (
    <div
      className="rounded-xl border p-4 flex flex-col gap-3"
      style={{
        borderColor: isTier1 ? '#A7F3D0' : '#FDE68A',
        backgroundColor: isTier1 ? '#F0FDF4' : '#FFFBEB',
      }}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-gray-800 truncate">{preview.name}</p>
          {preview.description && (
            <p className="text-xs text-gray-500 mt-0.5 line-clamp-2">{preview.description}</p>
          )}
        </div>
        <TierBadge tier={preview.tier} />
      </div>

      {/* Stats row */}
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
        {rows && <MetaChip icon={Database} label={rows} />}
        {cols && <MetaChip icon={BarChart2} label={cols} />}
        {sizeMb && <MetaChip icon={Database} label={sizeMb} />}
        {preview.years_covered && <MetaChip icon={Calendar} label={preview.years_covered} />}
        {preview.granularity && <MetaChip icon={MapPin} label={preview.granularity} />}
        {preview.sector && <MetaChip icon={Globe} label={preview.sector} />}
      </div>

      {/* Column preview */}
      {preview.columns_preview?.length > 0 && (
        <div>
          <p className="text-xs font-medium text-gray-600 mb-1.5">Columns</p>
          <div className="flex flex-wrap gap-1.5">
            {preview.columns_preview.slice(0, 10).map(col => (
              <span
                key={col.name}
                title={col.description || undefined}
                className="px-2 py-0.5 rounded text-xs"
                style={{ backgroundColor: '#E5E7EB', color: '#374151' }}
              >
                {col.name}
              </span>
            ))}
            {preview.columns_preview.length > 10 && (
              <span className="px-2 py-0.5 rounded text-xs" style={{ backgroundColor: '#E5E7EB', color: '#6B7280' }}>
                +{preview.columns_preview.length - 10} more
              </span>
            )}
          </div>
        </div>
      )}

      {/* Tier warning for non-pandas */}
      {!isTier1 && (
        <div
          className="flex items-start gap-2 rounded-lg px-3 py-2 text-xs"
          style={{ backgroundColor: '#FEF3C7', color: '#92400E' }}
        >
          <AlertCircle size={13} className="mt-0.5 shrink-0" />
          <span>
            {preview.tier === 'duckdb'
              ? `This dataset is ${sizeMb ?? 'large'} — larger than the 50 MB in-memory limit. Large dataset support is coming soon.`
              : `This dataset is ${sizeMb ?? 'very large'} — it requires zero-copy streaming. This feature is coming soon.`}
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * 2-step IDP connect flow for the Data Library new dataset page.
 *
 * Step 0 — Resolve: paste IDP URL → preview metadata
 * Step 1 — Import: download CSV → hand off to existing quality/analysis flow
 *
 * Props:
 *   onDatasetImported(meta) — called with the /idp/import response when done,
 *                             same shape as /upload so the parent can hand off
 *                             to DataWorkflowPanel seamlessly.
 *   showToast(message, type)
 */
export default function IDPConnectFlow({ onDatasetImported, showToast }) {
  const [step, setStep] = useState(0);
  const [url, setUrl] = useState('');
  const [resolving, setResolving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);

  // Tier 1 (pandas) and Tier 2 (duckdb) are both importable now.
  // Tier 3 (zerocopy) is still blocked — dataset too large for current backend.
  const canImport = preview && preview.tier !== 'zerocopy';

  const handleResolve = async () => {
    const trimmed = url.trim();
    if (!trimmed) {
      setError('Please paste an IDP dataset URL.');
      return;
    }
    setError(null);
    setPreview(null);
    setResolving(true);
    try {
      const res = await fetch(`${API}/idp/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || res.statusText);
      }
      setPreview(data);
      setStep(1);
    } catch (err) {
      setError(err.message || 'Could not resolve dataset. Check the URL and try again.');
    } finally {
      setResolving(false);
    }
  };

  const handleImport = async () => {
    setError(null);
    setImporting(true);
    try {
      const res = await fetch(`${API}/idp/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || res.statusText);
      }
      showToast?.('Dataset imported from IDP', 'success');
      onDatasetImported?.(data);
    } catch (err) {
      setError(err.message || 'Import failed. Please try again.');
      setImporting(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && step === 0 && !resolving) handleResolve();
  };

  const resetToStep0 = () => {
    setStep(0);
    setPreview(null);
    setError(null);
  };

  return (
    <div>
      <StepBar current={step} />

      {/* Step 0 — URL input */}
      {step === 0 && (
        <div className="flex flex-col gap-3">
          {/* Branding strip */}
          <div
            className="flex items-center gap-2 rounded-lg px-3 py-2.5"
            style={{ backgroundColor: '#F0FDF4', border: '1px solid #A7F3D0' }}
          >
            <Globe size={16} style={{ color: '#059669' }} />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold text-gray-700">India Data Portal</p>
              <p className="text-xs text-gray-500">Public government datasets via CKAN API</p>
            </div>
            <a
              href="https://indiadataportal.com"
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-0.5 text-xs"
              style={{ color: '#059669' }}
              onClick={e => e.stopPropagation()}
            >
              Browse <ExternalLink size={11} className="ml-0.5" />
            </a>
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">
              IDP dataset URL
            </label>
            <input
              type="url"
              value={url}
              onChange={e => { setUrl(e.target.value); setError(null); }}
              onKeyDown={handleKeyDown}
              placeholder="https://indiadataportal.com/p/…/r/…"
              className="w-full text-sm rounded-lg px-3 py-2 outline-none"
              style={{
                border: '1.5px solid #D1D5DB',
                color: '#111827',
                backgroundColor: '#FFFFFF',
              }}
              onFocus={e => { e.currentTarget.style.borderColor = '#059669'; }}
              onBlur={e => { e.currentTarget.style.borderColor = '#D1D5DB'; }}
            />
            <p className="text-xs text-gray-400 mt-1">
              Paste the URL from any dataset page on indiadataportal.com
            </p>
          </div>

          {error && (
            <div
              className="flex items-start gap-2 rounded-lg px-3 py-2 text-xs"
              style={{ backgroundColor: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
            >
              <AlertCircle size={13} className="mt-0.5 shrink-0" />
              {error}
            </div>
          )}

          <button
            type="button"
            onClick={handleResolve}
            disabled={resolving || !url.trim()}
            className="w-full py-2.5 rounded-lg text-sm font-semibold text-white flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            style={{ backgroundColor: '#059669' }}
          >
            {resolving ? (
              <>
                <Loader2 size={15} className="animate-spin" />
                Resolving…
              </>
            ) : (
              <>
                <Search size={15} />
                Resolve dataset
              </>
            )}
          </button>
        </div>
      )}

      {/* Step 1 — Preview and import */}
      {step === 1 && preview && (
        <div className="flex flex-col gap-3">
          <PreviewCard preview={preview} />

          {error && (
            <div
              className="flex items-start gap-2 rounded-lg px-3 py-2 text-xs"
              style={{ backgroundColor: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
            >
              <AlertCircle size={13} className="mt-0.5 shrink-0" />
              {error}
            </div>
          )}

          <button
            type="button"
            onClick={handleImport}
            disabled={importing || !canImport}
            title={!canImport ? 'Dataset too large (> 300 MB) — zero-copy streaming not yet supported' : undefined}
            className="w-full py-2.5 rounded-lg text-sm font-semibold text-white flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            style={{ backgroundColor: canImport ? '#059669' : '#9CA3AF' }}
          >
            {importing ? (
              <>
                <Loader2 size={15} className="animate-spin" />
                {preview?.tier === 'duckdb' ? 'Converting to Parquet…' : 'Downloading…'}
              </>
            ) : (
              <>
                <ChevronRight size={15} />
                {canImport ? 'Import dataset' : 'Too large — not yet supported'}
              </>
            )}
          </button>

          <button
            type="button"
            onClick={resetToStep0}
            disabled={importing}
            className="w-full py-2 rounded-lg text-sm font-medium text-gray-500"
          >
            ← Try a different URL
          </button>
        </div>
      )}
    </div>
  );
}
