import React, { useState, useRef, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Upload, Globe, Database } from 'lucide-react';
import { useDatasets } from '../contexts/DatasetContext';
import { useConfig } from '../contexts/ConfigContext';
import { useAuth } from '../contexts/AuthContext';
import DataWorkflowPanel from '../components/ui/DataWorkflowPanel';
import IDPConnectFlow from '../components/ui/IDPConnectFlow';
import DBConnectFlow from '../components/ui/DBConnectFlow';
import { fetchPreviewTable } from '../utils/fetchPreviewTable';

const API = process.env.REACT_APP_API_URL || 'http://localhost:8000';

function semanticSourceKeyFromName(name) {
  if (!name) return '';
  const normalized = String(name)
    .trim()
    .toLowerCase()
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    .replace(/\.(csv|xlsx?)$/i, '')
    .replace(/[\s_-]+/g, ' ')
    .trim();
  return normalized ? `source:${normalized}` : '';
}

export default function DatasetLibraryNewPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const {
    datasets,
    setDatasets,
    setActiveDatasetId,
    updateDataset,
    pendingRelationships,
    setPendingRelationships,
    confirmedRelationships,
    setConfirmedRelationships,
  } = useDatasets();
  const { apiKey, selectedModel, gemmaModel, updateTokenUsage } = useConfig();

  // 'choose' | 'file' | 'idp' | 'db'  — which source the user selected
  // Pre-select 'db' if navigated from DataLibraryPage's Connect Database button.
  const [source, setSource] = useState(location?.state?.source || 'choose');

  const [workflowStep, setWorkflowStep] = useState(1);
  const [fileQuality, setFileQuality] = useState({});
  const [analysisResults, setAnalysisResults] = useState({});
  const [joinPreview, setJoinPreview] = useState(null);
  const [toast, setToast] = useState(null);

  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState(null);
  const fileInputRef = useRef(null);

  // Local staging state — always starts empty when the page is visited so that
  // context-restored datasets (from page refresh) never hijack the upload flow.
  // The shared context `datasets` is still updated in parallel so the canvas
  // always has the latest dataset available.
  const [localDatasets, setLocalDatasets] = useState([]);

  const showToast = useCallback((message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  }, []);

  const nonMergedDatasets = localDatasets.filter(d => !d.isMerged);
  const hasOneFile = nonMergedDatasets.length === 1;

  const uploadFiles = useCallback(async (files) => {
    const list = Array.from(files || []).slice(0, 1);
    if (list.length === 0) return;
    setUploading(true);
    setUploadError(null);
    const uploaded = [];
    try {
      for (const file of list) {
        const formData = new FormData();
        formData.append('file', file);
        const res = await fetch(`${API}/upload`, { method: 'POST', body: formData });
        if (!res.ok) throw new Error(`Failed to upload ${file.name}`);
        const data = await res.json();
        uploaded.push({
          id: data.dataset_id,
          filename: data.filename,
          rows: data.rows,
          dimensions: data.dimensions,
          measures: data.measures,
          storageTier: data.storage_tier || 'pandas',
          uploadedAt: new Date().toISOString(),
        });
      }
      setLocalDatasets(uploaded);
      setDatasets(prev => [...prev.filter(d => d.isMerged), ...uploaded]);
      if (uploaded.length > 0) {
        setActiveDatasetId(uploaded[0].id);
      }
      setWorkflowStep(1);
      setFileQuality({});
      setAnalysisResults({});
    } catch (err) {
      setUploadError(err.message);
    } finally {
      setUploading(false);
    }
  }, [setDatasets, setActiveDatasetId]);

  const handleFileChange = (e) => {
    const files = e.target.files;
    if (!files?.length) return;
    uploadFiles(files);
    e.target.value = '';
  };

  const handleDrop = (e) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files || []).filter(f =>
      f.name.endsWith('.csv') || f.name.endsWith('.xlsx') || f.name.endsWith('.xls')
    );
    if (files.length > 0) uploadFiles([files[0]]);
  };

  // Called by IDPConnectFlow when /idp/import succeeds.
  // The response has the same shape as /upload, so we can reuse the same
  // dataset registration path that uploadFiles() uses.
  const handleIDPImport = useCallback((data) => {
    const entry = {
      id: data.dataset_id,
      filename: data.filename,
      rows: data.rows,
      dimensions: data.dimensions,
      measures: data.measures,
      storageTier: data.storage_tier || 'pandas',
      uploadedAt: new Date().toISOString(),
      source: 'idp-ckan',
    };
    setLocalDatasets([entry]);
    setDatasets(prev => [...prev.filter(d => d.isMerged), entry]);
    setActiveDatasetId(entry.id);
    setWorkflowStep(1);
    setFileQuality({});
    setAnalysisResults({});
  }, [setDatasets, setActiveDatasetId]);

  const handleDBImport = useCallback((data) => {
    const entry = {
      id: data.dataset_id,
      filename: data.filename,
      rows: data.rows,
      dimensions: data.dimensions,
      measures: data.measures,
      storageTier: data.storage_tier || 'duckdb',
      uploadedAt: new Date().toISOString(),
      source: data.source || 'db',
    };
    setLocalDatasets([entry]);
    setDatasets(prev => [...prev.filter(d => d.isMerged), entry]);
    setActiveDatasetId(entry.id);
    setWorkflowStep(1);
    setFileQuality({});
    setAnalysisResults({});
  }, [setDatasets, setActiveDatasetId]);

  const handleClose = () => navigate('/library');

  const handleSingleLibrarySave = useCallback(async () => {
    const ds = nonMergedDatasets[0];
    if (!ds || !user?.id) {
      showToast('Missing dataset or sign-in', 'error');
      return;
    }
    const analysis = analysisResults[ds.id] ?? null;
    const quality = fileQuality[ds.id] ?? null;
    const nameStem = (ds.filename || 'dataset').replace(/\.(csv|xlsx?)$/i, '') || 'Dataset';

    // Derive updated dims/measures from user-edited col_type fields in analysis.columns.
    // Fall back to the original upload-time arrays when no analysis was run.
    const analysisColumns = analysis?.columns || [];
    const hasColtypeStamped = analysisColumns.some(c => c.col_type !== undefined);
    const finalDimensions = hasColtypeStamped
      ? analysisColumns.filter(c => c.col_type === 'dimension').map(c => c.name)
      : (ds.dimensions ?? null);
    const finalMeasures = hasColtypeStamped
      ? analysisColumns.filter(c => c.col_type === 'measure').map(c => c.name)
      : (ds.measures ?? null);

    try {
      // Persist corrections to in-session metadata before library save.
      if (hasColtypeStamped) {
        await fetch(`${API}/datasets/${ds.id}/column-types`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dimensions: finalDimensions, measures: finalMeasures }),
        });
      }

      // Skip fetchPreviewTable for Tier 2 (DuckDB/Parquet) datasets — a GROUP BY
      // across all columns on millions of rows produces an unbounded response and
      // crashes the browser tab. The library still works without a preview table.
      const isTier2 = ds.storageTier === 'duckdb';
      const { preview_table, preview_truncated } = isTier2
        ? { preview_table: [], preview_truncated: false }
        : await fetchPreviewTable(ds.id, finalDimensions, finalMeasures);

      const res = await fetch(`${API}/schemas`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: user.id,
          name: nameStem,
          file_count: 1,
          record_count: ds.rows ?? 0,
          relationships: [],
          merged_dataset_id: null,
          library_snapshot: {
            source_filename: ds.filename,
            semantic_source_key: semanticSourceKeyFromName(ds.filename),
            analysis,
            quality,
            dimensions: finalDimensions,
            measures: finalMeasures,
            rows: ds.rows ?? null,
            preview_table,
            ...(preview_truncated ? { preview_truncated: true } : {}),
            storage_tier: ds.storageTier || 'pandas',
          },
        }),
      });
      if (!res.ok) {
        const detail = await res.text();
        throw new Error(detail || res.statusText);
      }
      // ── Semantic Layer v2: trigger background metric auto-generation ──────────
      // Fire-and-forget: we don't await this so the user isn't blocked.
      try {
        const savedSchema = await res.clone().json().catch(() => null);
        const newSchemaId = savedSchema?.id;
        if (newSchemaId) {
          fetch(`${API}/schemas/${newSchemaId}/metrics/auto-generate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ api_key: apiKey || '' }),
          }).catch(() => {}); // silent background call
        }
      } catch (_) {}
      showToast('Dataset saved to Data Library', 'success');
      navigate('/library');
    } catch (err) {
      console.error(err);
      showToast(err.message || 'Could not save to library', 'error');
    }
  }, [nonMergedDatasets, analysisResults, fileQuality, user?.id, navigate, showToast]);

  return (
    <div className="flex flex-col h-full" style={{ backgroundColor: '#F8FAFC' }}>
      <div
        className="flex items-center gap-3 px-6 py-4 border-b flex-shrink-0"
        style={{ backgroundColor: '#FFFFFF', borderColor: '#E5E7EB' }}
      >
        <button
          type="button"
          onClick={handleClose}
          className="text-gray-400 hover:text-gray-700 transition-colors flex items-center gap-1 text-sm"
        >
          ← Back
        </button>
        <div className="w-px h-4 mx-1" style={{ backgroundColor: '#E5E7EB' }} />
        <div>
          <h1 style={{ fontSize: '15px', fontWeight: 700, color: '#111827' }}>
            {hasOneFile ? nonMergedDatasets[0].filename : 'New dataset'}
          </h1>
          <p style={{ fontSize: '12px', color: '#9CA3AF' }}>Dataset workflow</p>
        </div>
      </div>

      {toast && (
        <div
          className="fixed top-4 right-4 z-50 px-4 py-3 rounded-lg text-sm shadow-lg"
          style={{
            backgroundColor: toast.type === 'error' ? '#FEF2F2' : '#F0FDF4',
            color: toast.type === 'error' ? '#DC2626' : '#16A34A',
            border: `1px solid ${toast.type === 'error' ? '#FECACA' : '#86EFAC'}`,
          }}
        >
          {toast.message}
        </div>
      )}

      {/* Source-selection screen — shown until either a file is uploaded or an IDP dataset is imported */}
      {!hasOneFile && source === 'choose' && (
        <div className="flex-1 flex flex-col items-center justify-center p-8">
          <div className="w-full max-w-lg flex flex-col gap-4">
            <p style={{ fontSize: '14px', fontWeight: 600, color: '#374151', textAlign: 'center' }}>
              How would you like to add a dataset?
            </p>

            {/* Upload CSV card */}
            <button
              type="button"
              onClick={() => setSource('file')}
              className="flex items-center gap-4 rounded-2xl border-2 p-5 text-left transition-colors"
              style={{ borderColor: '#D1D5DB', backgroundColor: '#FFFFFF' }}
              onMouseEnter={e => { e.currentTarget.style.borderColor = '#059669'; e.currentTarget.style.backgroundColor = '#F0FDF4'; }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = '#D1D5DB'; e.currentTarget.style.backgroundColor = '#FFFFFF'; }}
            >
              <div
                className="w-12 h-12 rounded-xl flex items-center justify-center shrink-0"
                style={{ backgroundColor: '#ECFDF5' }}
              >
                <Upload size={22} style={{ color: '#059669' }} />
              </div>
              <div>
                <p style={{ fontSize: '14px', fontWeight: 600, color: '#111827' }}>Upload a file</p>
                <p style={{ fontSize: '13px', color: '#6B7280', marginTop: '2px' }}>
                  CSV or Excel — quality check and AI analysis, then save to your Data Library
                </p>
              </div>
            </button>

            {/* Connect to IDP card */}
            <button
              type="button"
              onClick={() => setSource('idp')}
              className="flex items-center gap-4 rounded-2xl border-2 p-5 text-left transition-colors"
              style={{ borderColor: '#D1D5DB', backgroundColor: '#FFFFFF' }}
              onMouseEnter={e => { e.currentTarget.style.borderColor = '#059669'; e.currentTarget.style.backgroundColor = '#F0FDF4'; }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = '#D1D5DB'; e.currentTarget.style.backgroundColor = '#FFFFFF'; }}
            >
              <div
                className="w-12 h-12 rounded-xl flex items-center justify-center shrink-0"
                style={{ backgroundColor: '#ECFDF5' }}
              >
                <Globe size={22} style={{ color: '#059669' }} />
              </div>
              <div>
                <p style={{ fontSize: '14px', fontWeight: 600, color: '#111827' }}>Connect to India Data Portal</p>
                <p style={{ fontSize: '13px', color: '#6B7280', marginTop: '2px' }}>
                  Paste an IDP dataset URL — metadata and column descriptions fetched automatically
                </p>
              </div>
            </button>

            {/* Connect a Database card */}
            <button
              type="button"
              onClick={() => setSource('db')}
              className="flex items-center gap-4 rounded-2xl border-2 p-5 text-left transition-colors"
              style={{ borderColor: '#D1D5DB', backgroundColor: '#FFFFFF' }}
              onMouseEnter={e => { e.currentTarget.style.borderColor = '#4F46E5'; e.currentTarget.style.backgroundColor = '#EEF2FF'; }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = '#D1D5DB'; e.currentTarget.style.backgroundColor = '#FFFFFF'; }}
            >
              <div
                className="w-12 h-12 rounded-xl flex items-center justify-center shrink-0"
                style={{ backgroundColor: '#EEF2FF' }}
              >
                <Database size={22} style={{ color: '#4F46E5' }} />
              </div>
              <div>
                <p style={{ fontSize: '14px', fontWeight: 600, color: '#111827' }}>Connect a Database</p>
                <p style={{ fontSize: '13px', color: '#6B7280', marginTop: '2px' }}>
                  PostgreSQL or MySQL — import tables directly, up to 300 MB via DuckDB
                </p>
              </div>
            </button>
          </div>
        </div>
      )}

      {/* File upload drop-zone */}
      {!hasOneFile && source === 'file' && (
        <div className="flex-1 flex flex-col items-center justify-center p-8">
          <div
            className="w-full max-w-lg rounded-2xl border-2 border-dashed flex flex-col items-center justify-center gap-4 p-12 transition-colors cursor-pointer"
            style={{ borderColor: '#D1D5DB', backgroundColor: '#FFFFFF' }}
            onDragOver={e => e.preventDefault()}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
          >
            <div
              className="w-14 h-14 rounded-full flex items-center justify-center"
              style={{ backgroundColor: '#ECFDF5' }}
            >
              <Upload size={24} style={{ color: '#059669' }} />
            </div>
            <div className="text-center">
              <p style={{ fontSize: '15px', fontWeight: 600, color: '#374151' }}>
                Upload a CSV or Excel file
              </p>
              <p style={{ fontSize: '13px', color: '#9CA3AF', marginTop: '4px' }}>
                Quality check and AI analysis — then save to your Data Library
              </p>
            </div>

            {uploading && (
              <p style={{ fontSize: '13px', color: '#6B7280' }}>Uploading…</p>
            )}
            {uploadError && (
              <p style={{ fontSize: '13px', color: '#DC2626' }}>{uploadError}</p>
            )}

            <button
              type="button"
              onClick={e => { e.stopPropagation(); fileInputRef.current?.click(); }}
              className="px-5 py-2 rounded-lg text-sm font-medium text-white"
              style={{ backgroundColor: '#059669' }}
            >
              {uploading ? 'Uploading…' : 'Select file'}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setSource('choose')}
            className="mt-4 text-sm text-gray-400 hover:text-gray-600"
          >
            ← Back
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xlsx,.xls"
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />
        </div>
      )}

      {/* IDP connect flow */}
      {!hasOneFile && source === 'idp' && (
        <div className="flex-1 flex flex-col items-center justify-center p-8">
          <div
            className="w-full max-w-lg rounded-2xl p-6"
            style={{ backgroundColor: '#FFFFFF', border: '1px solid #E5E7EB' }}
          >
            <IDPConnectFlow
              onDatasetImported={handleIDPImport}
              showToast={showToast}
            />
          </div>
          <button
            type="button"
            onClick={() => setSource('choose')}
            className="mt-4 text-sm text-gray-400 hover:text-gray-600"
          >
            ← Back
          </button>
        </div>
      )}

      {/* Database connect flow */}
      {!hasOneFile && source === 'db' && (
        <div className="flex-1 flex flex-col items-center justify-center p-8">
          <div
            className="w-full max-w-lg rounded-2xl p-6"
            style={{ backgroundColor: '#FFFFFF', border: '1px solid #E5E7EB' }}
          >
            <DBConnectFlow
              onDatasetImported={handleDBImport}
              showToast={showToast}
            />
          </div>
          <button
            type="button"
            onClick={() => setSource('choose')}
            className="mt-4 text-sm text-gray-400 hover:text-gray-600"
          >
            ← Back
          </button>
        </div>
      )}

      {/* DataWorkflowPanel — shown once a dataset (from either source) is loaded */}
      {hasOneFile && (
        <div className="flex-1 min-h-0">
          <DataWorkflowPanel
            variant="page"
            workflowKind="singleLibrary"
            datasets={localDatasets}
            workflowStep={workflowStep}
            setWorkflowStep={setWorkflowStep}
            fileQuality={fileQuality}
            setFileQuality={setFileQuality}
            analysisResults={analysisResults}
            setAnalysisResults={setAnalysisResults}
            joinPreview={joinPreview}
            setJoinPreview={setJoinPreview}
            pendingRelationships={pendingRelationships}
            setPendingRelationships={setPendingRelationships}
            confirmedRelationships={confirmedRelationships}
            setConfirmedRelationships={setConfirmedRelationships}
            apiKey={apiKey}
            selectedModel={selectedModel}
            gemmaModel={gemmaModel}
            updateTokenUsage={updateTokenUsage}
            onSingleLibrarySave={handleSingleLibrarySave}
            onClose={handleClose}
            setActiveDatasetId={setActiveDatasetId}
            showToast={showToast}
            onDatasetMetaUpdated={(datasetId, patch) => updateDataset(datasetId, patch)}
          />
        </div>
      )}
    </div>
  );
}
