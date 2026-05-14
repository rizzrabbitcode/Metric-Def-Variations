import React, { useState, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Upload } from 'lucide-react';
import { useDatasets } from '../contexts/DatasetContext';
import { useConfig } from '../contexts/ConfigContext';
import { useAuth } from '../contexts/AuthContext';
import DataWorkflowPanel from '../components/ui/DataWorkflowPanel';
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

  const [workflowStep, setWorkflowStep] = useState(1);
  const [fileQuality, setFileQuality] = useState({});
  const [analysisResults, setAnalysisResults] = useState({});
  const [joinPreview, setJoinPreview] = useState(null);
  const [toast, setToast] = useState(null);

  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState(null);
  const fileInputRef = useRef(null);

  const showToast = useCallback((message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  }, []);

  const nonMergedDatasets = datasets.filter(d => !d.isMerged);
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
          uploadedAt: new Date().toISOString(),
        });
      }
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

      const { preview_table, preview_truncated } = await fetchPreviewTable(
        ds.id,
        finalDimensions,
        finalMeasures
      );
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
          },
        }),
      });
      if (!res.ok) {
        const detail = await res.text();
        throw new Error(detail || res.statusText);
      }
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

      {!hasOneFile ? (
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

          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xlsx,.xls"
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />
        </div>
      ) : (
        <div className="flex-1 min-h-0">
          <DataWorkflowPanel
            variant="page"
            workflowKind="singleLibrary"
            datasets={datasets}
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
