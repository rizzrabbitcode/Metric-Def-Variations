import React, { useState, useEffect, useCallback, Suspense } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, AlertCircle } from 'lucide-react';
import SchemaGraph from '../components/schema/SchemaGraph';
import SchemaNodeDetail from '../components/schema/SchemaNodeDetail';
import MetricsPanel from '../components/dataset/MetricsPanel';
import { useConfig } from '../contexts/ConfigContext';

const MetricsDefinitionWorkspace = React.lazy(
  () => import('../components/metrics/MetricsDefinitionWorkspace')
);

const API = process.env.REACT_APP_API_URL || 'http://localhost:8000';

function sourceFilenameForDatasetId(schema, datasetId) {
  const rels = Array.isArray(schema?.relationships) ? schema.relationships : [];
  for (const rel of rels) {
    if (rel.dataset_a_id === datasetId && rel.dataset_a_name) return rel.dataset_a_name.trim();
    if (rel.dataset_b_id === datasetId && rel.dataset_b_name) return rel.dataset_b_name.trim();
  }
  return null;
}

// ─── Build graph nodes + edges from a schema record ───────────────────────────
function buildGraph(schema) {
  if (!schema) return { nodes: [], edges: [] };

  const relationships = Array.isArray(schema.relationships) ? schema.relationships : [];

  // Collect unique source datasets from relationship links
  const sourceMap = new Map(); // id → { id, label (filename) }
  relationships.forEach(rel => {
    if (rel.dataset_a_id && rel.dataset_a_name) {
      sourceMap.set(rel.dataset_a_id, { id: rel.dataset_a_id, label: rel.dataset_a_name });
    }
    if (rel.dataset_b_id && rel.dataset_b_name) {
      sourceMap.set(rel.dataset_b_id, { id: rel.dataset_b_id, label: rel.dataset_b_name });
    }
  });

  const nodes = [];

  // Source CSV nodes
  sourceMap.forEach(ds => {
    nodes.push({ id: ds.id, label: ds.label, nodeType: 'source', rows: null });
  });

  // Output / merged flat table node
  if (schema.merged_dataset_id) {
    nodes.push({
      id: schema.merged_dataset_id,
      label: schema.name || 'Flat Table',
      nodeType: 'output',
      rows: schema.record_count || null,
      dimensions: null,
      measures: null,
    });
  }

  const edges = [];

  // Join edges between source tables (from relationships)
  relationships.forEach(rel => {
    if (rel.dataset_a_id && rel.dataset_b_id) {
      const cardinality = rel.cardinality ? ` (${rel.cardinality})` : '';
      edges.push({
        id: `rel-${rel.link_id || `${rel.dataset_a_id}-${rel.dataset_b_id}`}`,
        source: rel.dataset_a_id,
        target: rel.dataset_b_id,
        label: `${rel.col_a} → ${rel.col_b}${cardinality}`,
        dashed: false,
      });
    }
  });

  // Lineage edges from each source to the merged output
  if (schema.merged_dataset_id) {
    sourceMap.forEach(ds => {
      edges.push({
        id: `lineage-${ds.id}`,
        source: ds.id,
        target: schema.merged_dataset_id,
        label: '',
        dashed: true,
      });
    });
  }

  // Single-file library row: no relationship IDs — one synthetic node for display
  if (nodes.length === 0 && Number(schema.file_count) === 1 && schema.library_snapshot?.source_filename) {
    const nid = `${schema.id}-library`;
    nodes.push({
      id: nid,
      label: schema.library_snapshot.source_filename,
      nodeType: 'source',
      rows: schema.library_snapshot.rows ?? schema.record_count ?? null,
    });
  }

  return { nodes, edges };
}

// ─── Page component ───────────────────────────────────────────────────────────
export default function SchemaVisualizationPage() {
  const { schemaId } = useParams();
  const navigate = useNavigate();
  const { apiKey, selectedModel, gemmaModel } = useConfig();

  // ── Core data ──
  const [schema, setSchema]                 = useState(null);
  const [loadingSchema, setLoadingSchema]   = useState(true);
  const [schemaError, setSchemaError]       = useState(null);

  // ── Tab state ──
  const [activeTab, setActiveTab]           = useState('schema');

  // ── Per-node metadata ──
  // { [datasetId]: { dataset_summary, columns[] } }
  const [analysisMap, setAnalysisMap]       = useState({});
  // { [datasetId]: { dimensions, measures, rows } }
  const [metaMap, setMetaMap]               = useState({});
  // { [datasetId]: rows[] }
  const [previewMap, setPreviewMap]         = useState({});
  // { [datasetId]: 'not_in_session' | 'fetch_error' | null }
  const [previewErrorMap, setPreviewErrorMap] = useState({});
  const [previewLoadingMap, setPreviewLoadingMap] = useState({});

  // ── Selection ──
  const [selectedNodeId, setSelectedNodeId] = useState(null);


  // ── Step 1: Load the schema record ──
  useEffect(() => {
    if (!schemaId) return;
    setLoadingSchema(true);
    setSchemaError(null);
    fetch(`${API}/schemas/${schemaId}`)
      .then(r => {
        if (!r.ok) throw new Error('Schema not found');
        return r.json();
      })
      .then(data => {
        const rec = data.data || data;
        setSchema(rec);
        setAnalysisMap({});
        setMetaMap({});
        setPreviewMap({});
        setPreviewErrorMap({});
        setPreviewLoadingMap({});
        const libNodeId = `${rec.id}-library`;
        if (Number(rec.file_count) === 1 && rec.library_snapshot?.source_filename) {
          const snap = rec.library_snapshot;
          if (snap.analysis) {
            setAnalysisMap({ [libNodeId]: snap.analysis });
          }
          setMetaMap({
            [libNodeId]: {
              dataset_id: libNodeId,
              filename: snap.source_filename,
              rows: snap.rows ?? rec.record_count,
              dimensions: snap.dimensions || [],
              measures: snap.measures || [],
            },
          });
        }
        // Default selection: merged output node if present, else first source / library node
        if (rec.merged_dataset_id) {
          setSelectedNodeId(rec.merged_dataset_id);
        } else if (rec.relationships?.length > 0) {
          setSelectedNodeId(rec.relationships[0].dataset_a_id);
        } else if (Number(rec.file_count) === 1 && rec.library_snapshot?.source_filename) {
          setSelectedNodeId(libNodeId);
        }
      })
      .catch(err => setSchemaError(err.message))
      .finally(() => setLoadingSchema(false));
  }, [schemaId]);

  // ── Step 2: Load per-dataset metadata once schema is known ──
  useEffect(() => {
    if (!schema) return;

    const relationships = Array.isArray(schema.relationships) ? schema.relationships : [];
    // Unique source dataset IDs from relationships
    const sourceIds = new Map();
    relationships.forEach(rel => {
      if (rel.dataset_a_id) sourceIds.set(rel.dataset_a_id, rel.dataset_a_name);
      if (rel.dataset_b_id) sourceIds.set(rel.dataset_b_id, rel.dataset_b_name);
    });

    // Fetch AI analysis metadata for each source dataset
    const fetchAnalysis = async (datasetId) => {
      try {
        const res = await fetch(`${API}/dataset/${datasetId}/metadata`);
        if (!res.ok) return; // not in session — analysis unavailable
        const data = await res.json();
        if (data.metadata) {
          setAnalysisMap(prev => ({ ...prev, [datasetId]: data.metadata }));
        }
      } catch (_) { /* ignore */ }
    };

    sourceIds.forEach((_, id) => fetchAnalysis(id));
  }, [schema]);

  // ── Step 3: Load preview for a specific dataset ──
  const loadPreview = useCallback(async (datasetId) => {
    if (!datasetId || !schema) return;

    if (String(datasetId).endsWith('-library')) {
      setPreviewLoadingMap(prev => ({ ...prev, [datasetId]: true }));
      const snap = schema.library_snapshot;
      const rows = Array.isArray(snap?.preview_table) ? snap.preview_table : [];
      if (rows.length > 0) {
        setPreviewMap(prev => ({ ...prev, [datasetId]: rows }));
        setPreviewErrorMap(prev => ({ ...prev, [datasetId]: null }));
      } else {
        setPreviewMap(prev => ({ ...prev, [datasetId]: [] }));
        setPreviewErrorMap(prev => ({ ...prev, [datasetId]: 'legacy_no_preview' }));
      }
      setPreviewLoadingMap(prev => ({ ...prev, [datasetId]: false }));
      return;
    }

    setPreviewLoadingMap(prev => ({ ...prev, [datasetId]: true }));
    setPreviewErrorMap(prev => ({ ...prev, [datasetId]: null }));
    try {
      const metaRes = await fetch(`${API}/datasets/${datasetId}/meta`);
      if (!metaRes.ok) {
        const fn = sourceFilenameForDatasetId(schema, datasetId);
        const blob = fn ? schema.source_previews?.[fn] : null;
        const fallback = Array.isArray(blob?.preview_table) ? blob.preview_table : [];
        if (fallback.length > 0) {
          setMetaMap(prev => ({
            ...prev,
            [datasetId]: {
              dataset_id: datasetId,
              filename: fn,
              rows: blob.rows ?? null,
              dimensions: blob.dimensions || [],
              measures: blob.measures || [],
            },
          }));
          setPreviewMap(prev => ({ ...prev, [datasetId]: fallback }));
          setPreviewErrorMap(prev => ({ ...prev, [datasetId]: null }));
          return;
        }
        setPreviewErrorMap(prev => ({ ...prev, [datasetId]: 'not_in_session' }));
        return;
      }
      const metaData = await metaRes.json();
      setMetaMap(prev => ({ ...prev, [datasetId]: metaData }));

      const allCols = [...(metaData.dimensions || []), ...(metaData.measures || [])];
      if (allCols.length > 0) {
        const chartRes = await fetch(`${API}/charts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            dataset_id: datasetId,
            dimensions: allCols.slice(0, 20),
            measures: [],
            agg: 'count',
          }),
        });
        if (chartRes.ok) {
          const chartData = await chartRes.json();
          setPreviewMap(prev => ({ ...prev, [datasetId]: chartData.table || [] }));
        } else {
          setPreviewMap(prev => ({ ...prev, [datasetId]: [] }));
        }
      } else {
        setPreviewMap(prev => ({ ...prev, [datasetId]: [] }));
      }
    } catch (_) {
      setPreviewErrorMap(prev => ({ ...prev, [datasetId]: 'fetch_error' }));
    } finally {
      setPreviewLoadingMap(prev => ({ ...prev, [datasetId]: false }));
    }
  }, [schema]);

  // Load preview when selected node changes (and it hasn't been loaded yet)
  useEffect(() => {
    if (!selectedNodeId) return;
    if (previewMap[selectedNodeId] !== undefined) return; // already loaded
    if (previewErrorMap[selectedNodeId]) return;
    loadPreview(selectedNodeId);
  }, [selectedNodeId, previewMap, previewErrorMap, loadPreview]);


  // ── Derived graph data ──
  const { nodes: graphNodes, edges: graphEdges } = schema ? buildGraph(schema) : { nodes: [], edges: [] };

  // Enrich graph nodes with loaded meta and analysis columns
  const enrichedNodes = graphNodes.map(n => {
    const meta = metaMap[n.id];
    const analysis = analysisMap[n.id];
    return {
      ...n,
      rows: meta?.rows ?? n.rows,
      dimensions: meta?.dimensions?.length ?? n.dimensions,
      measures: meta?.measures?.length ?? n.measures,
      columns: analysis?.columns || [],
      dimensionsList: meta?.dimensions || [],
    };
  });

  // Selected node full object
  const selectedGraphNode = enrichedNodes.find(n => n.id === selectedNodeId) || null;
  const selectedAnalysis  = selectedNodeId ? (analysisMap[selectedNodeId] || null) : null;
  const selectedMeta      = selectedNodeId ? (metaMap[selectedNodeId] || null) : null;
  const selectedPreview   = selectedNodeId ? (previewMap[selectedNodeId] ?? null) : null;
  const selectedPrevLoading = selectedNodeId ? (previewLoadingMap[selectedNodeId] || false) : false;
  const selectedPrevError   = selectedNodeId ? (previewErrorMap[selectedNodeId] || null) : null;

  // ── Render: loading / error states ──
  if (loadingSchema) {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          color: '#6B7280',
          fontSize: 14,
          gap: 10,
        }}
      >
        <div
          style={{
            width: 20,
            height: 20,
            border: '2.5px solid #E5E7EB',
            borderTopColor: '#2563EB',
            borderRadius: '50%',
            animation: 'spin 0.7s linear infinite',
          }}
        />
        Loading schema…
      </div>
    );
  }

  if (schemaError) {
    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          gap: 12,
          color: '#6B7280',
        }}
      >
        <AlertCircle size={32} style={{ color: '#F59E0B' }} />
        <p style={{ fontSize: 14, fontWeight: 600, color: '#374151' }}>Schema not found</p>
        <p style={{ fontSize: 12 }}>{schemaError}</p>
        <button
          onClick={() => navigate('/library')}
          style={{
            marginTop: 8,
            fontSize: 13,
            fontWeight: 600,
            color: '#2563EB',
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            textDecoration: 'underline',
          }}
        >
          ← Back to Library
        </button>
      </div>
    );
  }

  const schemaName = schema?.name || 'Schema';
  const createdDate = schema?.created_at
    ? new Date(schema.created_at).toLocaleDateString('en-US', {
        month: 'short', day: 'numeric', year: 'numeric',
      })
    : '';

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        backgroundColor: '#F8FAFC',
        overflow: 'hidden',
      }}
    >
      {/* ── Header ── */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: '12px 24px',
          backgroundColor: '#FFFFFF',
          borderBottom: '1px solid #E5E7EB',
          flexShrink: 0,
        }}
      >
        <button
          onClick={() => navigate('/library')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 13,
            color: '#6B7280',
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            padding: '4px 0',
            transition: 'color 0.15s',
          }}
          onMouseOver={e => e.currentTarget.style.color = '#111827'}
          onMouseOut={e => e.currentTarget.style.color = '#6B7280'}
        >
          <ArrowLeft size={15} />
          Back
        </button>

        <div style={{ width: 1, height: 20, backgroundColor: '#E5E7EB' }} />

        <div>
          <h1 style={{ fontSize: 15, fontWeight: 700, color: '#111827', lineHeight: 1.2 }}>
            {schemaName}
          </h1>
          {createdDate && (
            <p style={{ fontSize: 11, color: '#9CA3AF', marginTop: 1 }}>
              Created {createdDate}
              {schema?.file_count ? ` · ${schema.file_count} source files` : ''}
              {schema?.relationships?.length
                ? ` · ${schema.relationships.length} join${schema.relationships.length !== 1 ? 's' : ''}`
                : ''}
            </p>
          )}
        </div>
      </div>

      {/* ── Body: graph + detail panel ── */}
      <>
      {/* ── Tab bar (only for single-file schemas) ── */}
      {Number(schema?.file_count) === 1 && (
        <div
          style={{
            display: 'flex',
            gap: 0,
            borderBottom: '1px solid #e5e7eb',
            background: '#fff',
            flexShrink: 0,
            paddingLeft: '20px',
          }}
        >
          {[
            { id: 'schema', label: 'Schema Graph' },
            { id: 'metrics', label: 'Metrics' },
            { id: 'metrics2', label: 'Metrics 2' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              style={{
                fontSize: '13px',
                fontWeight: activeTab === tab.id ? 700 : 500,
                color: activeTab === tab.id ? '#6366f1' : '#6b7280',
                background: 'none',
                border: 'none',
                borderBottom: `2px solid ${activeTab === tab.id ? '#6366f1' : 'transparent'}`,
                padding: '10px 16px 8px',
                cursor: 'pointer',
                transition: 'all 0.15s',
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {/* ── Metrics tab content ── */}
      {activeTab === 'metrics' && Number(schema?.file_count) === 1 && (
        <div style={{ flex: 1, overflow: 'auto', padding: '24px', background: '#f8fafc' }}>
          <MetricsPanel
            schemaId={schemaId}
            datasetId={schema?.merged_dataset_id || null}
            columns={
              Object.values(analysisMap)[0]?.columns ||
              schema?.library_snapshot?.analysis?.columns ||
              []
            }
          />
        </div>
      )}

      {/* ── Metrics 2 tab content ── */}
      {activeTab === 'metrics2' && Number(schema?.file_count) === 1 && (
        <div style={{ flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          <Suspense fallback={
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#6B7280', fontSize: 14 }}>
              Loading Metrics 2…
            </div>
          }>
            <MetricsDefinitionWorkspace
              schemaId={schemaId}
              datasetId={schema?.merged_dataset_id || null}
              columns={
                Object.values(analysisMap)[0]?.columns ||
                schema?.library_snapshot?.analysis?.columns ||
                []
              }
              sourceTable={schema?.library_snapshot?.source_filename || ''}
            />
          </Suspense>
        </div>
      )}

      {/* ── Schema tab content ── */}
      {(activeTab === 'schema' || Number(schema?.file_count) !== 1) && (
      <div style={{ display: 'flex', flex: 1, minHeight: 0, overflow: 'hidden' }}>
        {/* Left: React Flow graph */}
        <div
          style={{
            width: '42%',
            flexShrink: 0,
            borderRight: '1px solid #E5E7EB',
            backgroundColor: '#FAFBFC',
            position: 'relative',
          }}
        >
          <SchemaGraph
            nodes={enrichedNodes}
            edges={graphEdges}
            selectedNodeId={selectedNodeId}
            onNodeSelect={setSelectedNodeId}
          />
        </div>

        {/* Right: node detail panel */}
        <div style={{ flex: 1, minWidth: 0, backgroundColor: '#FFFFFF', overflow: 'hidden' }}>
          <SchemaNodeDetail
            node={selectedGraphNode}
            analysis={selectedAnalysis}
            tableData={selectedPreview}
            tableMeta={selectedMeta}
            previewLoading={selectedPrevLoading}
            previewError={selectedPrevError}
            previewReCreateHref={
              selectedNodeId && String(selectedNodeId).endsWith('-library')
                ? '/library/datasets/new'
                : '/library/schemas/new'
            }
            onLibraryAnalysisSaved={(nextAnalysis) => {
              if (!schema?.id) return;
              const libId = `${schema.id}-library`;
              setAnalysisMap((prev) => ({ ...prev, [libId]: nextAnalysis }));
              setSchema((rec) => {
                if (!rec) return rec;
                return {
                  ...rec,
                  library_snapshot: {
                    ...(rec.library_snapshot || {}),
                    analysis: nextAnalysis,
                  },
                };
              });
            }}
            onRefreshPreview={() => {
              setPreviewMap(prev => { const n = { ...prev }; delete n[selectedNodeId]; return n; });
              setPreviewErrorMap(prev => { const n = { ...prev }; delete n[selectedNodeId]; return n; });
              loadPreview(selectedNodeId);
            }}
          />
        </div>
      </div>
      )}

      </>

      <style>{`
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      `}</style>
    </div>
  );
}

