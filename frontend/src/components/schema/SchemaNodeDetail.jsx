import React, { useState, useEffect, useCallback } from 'react';
import { AlertCircle, RefreshCw, Check, Save, Edit2, X } from 'lucide-react';
import ColumnTypeSelect from '../dataset/ColumnTypeSelect';

const API = process.env.REACT_APP_API_URL || 'http://localhost:8000';

// ─── Helpers ──────────────────────────────────────────────────────────────────
function StatChip({ label, color = 'gray' }) {
  const colors = {
    gray:   { bg: '#F3F4F6', text: '#6B7280', border: '#E5E7EB' },
    blue:   { bg: '#EFF6FF', text: '#2563EB', border: '#BFDBFE' },
    green:  { bg: '#F0FDF4', text: '#059669', border: '#A7F3D0' },
    purple: { bg: '#F5F3FF', text: '#7C3AED', border: '#DDD6FE' },
  };
  const c = colors[color] || colors.gray;
  return (
    <span
      style={{
        fontSize: 11,
        color: c.text,
        backgroundColor: c.bg,
        border: `1px solid ${c.border}`,
        borderRadius: 6,
        padding: '2px 8px',
        fontWeight: 500,
      }}
    >
      {label}
    </span>
  );
}

function NotInSessionWarning({ onReCreate, isLegacyNoPreview }) {
  return (
    <div
      style={{
        borderRadius: 10,
        border: '1px solid #FCD34D',
        backgroundColor: '#FFFBEB',
        padding: '14px 16px',
        marginBottom: 16,
      }}
    >
      <div style={{ display: 'flex', gap: 10 }}>
        <AlertCircle size={15} style={{ color: '#D97706', flexShrink: 0, marginTop: 1 }} />
        <div>
          <p style={{ fontSize: 13, fontWeight: 600, color: '#92400E', marginBottom: 4 }}>
            {isLegacyNoPreview ? 'No saved table preview' : 'Data not in this session'}
          </p>
          <p style={{ fontSize: 12, color: '#B45309', lineHeight: 1.5 }}>
            {isLegacyNoPreview
              ? 'This dataset was saved before table previews were stored. Re-upload the CSV in Data Library to refresh the preview, or open a newly saved dataset.'
              : 'The dataset lives in memory and is cleared when the backend restarts. Re-upload your original CSV files to view the table preview and descriptions again.'}
          </p>
          {onReCreate && (
            <button
              onClick={onReCreate}
              style={{
                marginTop: 8,
                fontSize: 12,
                fontWeight: 500,
                color: '#B45309',
                textDecoration: 'underline',
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                padding: 0,
              }}
            >
              {isLegacyNoPreview ? 'Add dataset in Data Library →' : 'Re-create schema →'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Section header with ghost edit / inline save-cancel ─────────────────────
function SectionHeader({ label, isEditing, isDirty, saving, savedAt, onEdit, onSave, onCancel }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 8,
      }}
    >
      <p
        style={{
          fontSize: 11,
          fontWeight: 700,
          color: '#6B7280',
          textTransform: 'uppercase',
          letterSpacing: '0.06em',
        }}
      >
        {label}
      </p>

      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        {savedAt ? (
          <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: '#059669', fontWeight: 500 }}>
            <Check size={12} />
            Saved
          </span>
        ) : isEditing ? (
          <>
            <button
              onClick={onCancel}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                padding: '3px 9px',
                fontSize: 11,
                fontWeight: 500,
                color: '#6B7280',
                backgroundColor: 'transparent',
                border: '1px solid #E5E7EB',
                borderRadius: 6,
                cursor: 'pointer',
              }}
            >
              <X size={10} />
              Cancel
            </button>
            <button
              onClick={onSave}
              disabled={!isDirty || saving}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                padding: '3px 9px',
                fontSize: 11,
                fontWeight: 600,
                color: isDirty ? '#FFFFFF' : '#9CA3AF',
                backgroundColor: isDirty ? '#2563EB' : '#F3F4F6',
                border: 'none',
                borderRadius: 6,
                cursor: isDirty ? 'pointer' : 'default',
                transition: 'background-color 0.15s',
              }}
            >
              <Save size={10} />
              {saving ? 'Saving…' : 'Save'}
            </button>
          </>
        ) : (
          <button
            onClick={onEdit}
            title="Edit"
            style={{
              display: 'flex',
              alignItems: 'center',
              padding: 4,
              color: '#9CA3AF',
              backgroundColor: 'transparent',
              border: 'none',
              borderRadius: 5,
              cursor: 'pointer',
              opacity: 0.5,
              transition: 'opacity 0.15s, color 0.15s',
            }}
            onMouseOver={e => { e.currentTarget.style.opacity = '1'; e.currentTarget.style.color = '#2563EB'; }}
            onMouseOut={e => { e.currentTarget.style.opacity = '0.5'; e.currentTarget.style.color = '#9CA3AF'; }}
          >
            <Edit2 size={13} />
          </button>
        )}
      </div>
    </div>
  );
}

// ─── Column description row ───────────────────────────────────────────────────
function ColumnRow({ col, editedDesc, onDescChange, colType, originalType, onTypeChange, isEditing }) {
  return (
    <div
      style={{
        borderBottom: '1px solid #F3F4F6',
        paddingBottom: 10,
        marginBottom: 10,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
        {/* Column name + dtype */}
        <div style={{ width: 140, flexShrink: 0 }}>
          <p
            style={{
              fontSize: 12,
              fontFamily: 'monospace',
              fontWeight: 600,
              color: '#374151',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={col.name}
          >
            {col.name}
          </p>
          <p style={{ fontSize: 10, color: '#9CA3AF', fontFamily: 'monospace' }}>
            {col.dtype || ''}
          </p>
        </div>

        {/* Description */}
        <div style={{ flex: 1 }}>
          {isEditing ? (
            <input
              type="text"
              value={editedDesc ?? col.description ?? ''}
              onChange={e => onDescChange(col.name, e.target.value)}
              placeholder="Add description…"
              style={{
                width: '100%',
                fontSize: 12,
                color: '#374151',
                border: '1px solid #E5E7EB',
                borderRadius: 6,
                padding: '4px 8px',
                outline: 'none',
                backgroundColor: '#FAFAFA',
              }}
              onFocus={e => { e.target.style.borderColor = '#2563EB'; e.target.style.backgroundColor = '#fff'; }}
              onBlur={e => { e.target.style.borderColor = '#E5E7EB'; e.target.style.backgroundColor = '#FAFAFA'; }}
            />
          ) : (
            <span style={{ fontSize: 12, color: '#6B7280', lineHeight: 1.5 }}>
              {editedDesc ?? col.description ?? <span style={{ color: '#D1D5DB', fontStyle: 'italic' }}>No description</span>}
            </span>
          )}

          {/* Sample values pill row */}
          {col.sample_values?.length > 0 && (
            <div style={{ marginTop: 4, display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              {col.sample_values.slice(0, 3).map((v, i) => (
                <span
                  key={i}
                  style={{
                    fontSize: 10,
                    color: '#9CA3AF',
                    backgroundColor: '#F3F4F6',
                    borderRadius: 4,
                    padding: '1px 6px',
                    fontFamily: 'monospace',
                  }}
                >
                  {String(v)}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Column type — dropdown in edit mode, badge in read-only mode */}
        {colType !== undefined && (
          isEditing ? (
            <ColumnTypeSelect
              value={colType}
              original={originalType}
              onChange={onTypeChange}
              useInlineStyles
            />
          ) : (
            <span
              style={{
                fontSize: 11,
                fontWeight: 500,
                color: colType === 'dimension' ? '#2563EB' : '#059669',
                backgroundColor: colType === 'dimension' ? '#EFF6FF' : '#F0FDF4',
                border: `1px solid ${colType === 'dimension' ? '#BFDBFE' : '#A7F3D0'}`,
                borderRadius: 6,
                padding: '3px 9px',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              {colType === 'dimension' ? 'Dimension' : 'Measure'}
            </span>
          )
        )}
      </div>
    </div>
  );
}

// ─── Table preview ────────────────────────────────────────────────────────────
function TablePreview({ tableData, meta, loading, error, onRefresh, previewReCreateHref }) {
  const displayCols = tableData ? Object.keys(tableData[0] || {}).slice(0, 12) : [];

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 10,
        }}
      >
        <p
          style={{
            fontSize: 11,
            fontWeight: 700,
            color: '#6B7280',
            textTransform: 'uppercase',
            letterSpacing: '0.06em',
          }}
        >
          Table Preview
        </p>
        {meta && onRefresh && (
          <button
            onClick={onRefresh}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              fontSize: 11,
              color: '#9CA3AF',
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              padding: 0,
            }}
            onMouseOver={e => e.currentTarget.style.color = '#2563EB'}
            onMouseOut={e => e.currentTarget.style.color = '#9CA3AF'}
          >
            <RefreshCw size={11} />
            Refresh
          </button>
        )}
      </div>

      {loading && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            justifyContent: 'center',
            padding: '24px 0',
            color: '#9CA3AF',
            fontSize: 13,
          }}
        >
          <div
            style={{
              width: 16,
              height: 16,
              border: '2px solid #E5E7EB',
              borderTopColor: '#2563EB',
              borderRadius: '50%',
              animation: 'spin 0.7s linear infinite',
            }}
          />
          Loading table…
        </div>
      )}

      {!loading && (error === 'not_in_session' || error === 'legacy_no_preview') && (
        <NotInSessionWarning
          isLegacyNoPreview={error === 'legacy_no_preview'}
          onReCreate={() => window.location.assign(previewReCreateHref || '/library/schemas/new')}
        />
      )}

      {!loading && !error && meta && tableData !== null && (
        <>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
            <StatChip label={`${meta.dimensions?.length || 0} dimensions`} color="blue" />
            <StatChip label={`${meta.measures?.length || 0} measures`} color="green" />
            <StatChip label={`${meta.rows?.toLocaleString()} rows`} color="gray" />
          </div>

          {tableData.length > 0 ? (
            <div
              style={{
                overflowX: 'auto',
                borderRadius: 10,
                border: '1px solid #E5E7EB',
                maxHeight: 320,
                overflowY: 'auto',
              }}
            >
              <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                <thead style={{ backgroundColor: '#F9FAFB', position: 'sticky', top: 0, zIndex: 1 }}>
                  <tr>
                    {displayCols.map(col => (
                      <th
                        key={col}
                        style={{
                          textAlign: 'left',
                          padding: '8px 10px',
                          color: '#374151',
                          fontWeight: 600,
                          whiteSpace: 'nowrap',
                          borderRight: '1px solid #F3F4F6',
                          borderBottom: '1px solid #E5E7EB',
                        }}
                      >
                        <div>
                          <div>{col}</div>
                          <div
                            style={{
                              fontSize: 10,
                              fontWeight: 400,
                              color: '#9CA3AF',
                              marginTop: 1,
                            }}
                          >
                            {meta.dimensions?.includes(col) ? 'dim' : 'msr'}
                          </div>
                        </div>
                      </th>
                    ))}
                    {Object.keys(tableData[0] || {}).length > 12 && (
                      <th
                        style={{
                          padding: '8px 10px',
                          color: '#9CA3AF',
                          fontWeight: 500,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        +{Object.keys(tableData[0]).length - 12} more
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {tableData.slice(0, 15).map((row, i) => (
                    <tr
                      key={i}
                      style={{ backgroundColor: i % 2 === 0 ? '#FFFFFF' : '#FAFAFA' }}
                    >
                      {displayCols.map(col => (
                        <td
                          key={col}
                          style={{
                            padding: '6px 10px',
                            color: '#374151',
                            whiteSpace: 'nowrap',
                            borderRight: '1px solid #F3F4F6',
                            maxWidth: 140,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {row[col] == null ? (
                            <span style={{ color: '#D1D5DB', fontStyle: 'italic' }}>null</span>
                          ) : (
                            String(row[col])
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {tableData.length > 15 && (
                <div
                  style={{
                    textAlign: 'center',
                    padding: '8px 0',
                    fontSize: 11,
                    color: '#9CA3AF',
                    borderTop: '1px solid #F3F4F6',
                    backgroundColor: '#FAFAFA',
                  }}
                >
                  Showing 15 of {tableData.length} rows
                </div>
              )}
            </div>
          ) : (
            <div
              style={{ textAlign: 'center', padding: '24px 0', fontSize: 12, color: '#9CA3AF' }}
            >
              No rows in this dataset.
            </div>
          )}
        </>
      )}

      {!loading && !error && !meta && (
        <div style={{ textAlign: 'center', padding: '24px 0', fontSize: 12, color: '#9CA3AF' }}>
          No dataset linked.
        </div>
      )}
    </div>
  );
}

// ─── Main SchemaNodeDetail component ─────────────────────────────────────────
export default function SchemaNodeDetail({
  node,
  analysis,
  tableData,
  tableMeta,
  previewLoading,
  previewError,
  onRefreshPreview,
  previewReCreateHref = '/library/schemas/new',
  onLibraryAnalysisSaved,
}) {
  const [summary, setSummary]               = useState('');
  const [editedCols, setEditedCols]         = useState({});
  const [editedTypes, setEditedTypes]       = useState({});
  const [saving, setSaving]                 = useState(false);
  const [savedDescAt, setSavedDescAt]       = useState(null);
  const [savedColsAt, setSavedColsAt]       = useState(null);
  const [isEditingDesc, setIsEditingDesc]   = useState(false);
  const [isEditingCols, setIsEditingCols]   = useState(false);

  useEffect(() => {
    setSummary(analysis?.dataset_summary || '');
    setEditedCols({});
    setEditedTypes({});
    setSavedDescAt(null);
    setSavedColsAt(null);
    setIsEditingDesc(false);
    setIsEditingCols(false);
  }, [node?.id, analysis]);

  const handleColChange = useCallback((colName, value) => {
    setEditedCols(prev => ({ ...prev, [colName]: value }));
  }, []);

  const handleTypeChange = useCallback((colName, type) => {
    setEditedTypes(prev => ({ ...prev, [colName]: type }));
  }, []);

  const isDirtyDesc = summary !== (analysis?.dataset_summary || '');
  const isDirtyCols = Object.keys(editedCols).length > 0 || Object.keys(editedTypes).length > 0;

  const handleCancelDesc = useCallback(() => {
    setSummary(analysis?.dataset_summary || '');
    setIsEditingDesc(false);
  }, [analysis]);

  const handleCancelCols = useCallback(() => {
    setEditedCols({});
    setEditedTypes({});
    setIsEditingCols(false);
  }, []);

  // Unified save — persists all dirty state regardless of which section triggered it
  const handleSave = useCallback(async (section) => {
    if (!node?.id) return;
    setSaving(true);
    try {
      const baseCols = analysis?.columns || [];
      const colDescs = {};
      baseCols.forEach(c => {
        colDescs[c.name] = editedCols[c.name] ?? c.description ?? '';
      });

      const metaDims = Array.isArray(tableMeta?.dimensions) ? tableMeta.dimensions : [];
      const updatedDims = baseCols
        .filter(c => (editedTypes[c.name] ?? (metaDims.includes(c.name) ? 'dimension' : 'measure')) === 'dimension')
        .map(c => c.name);
      const updatedMsrs = baseCols
        .filter(c => (editedTypes[c.name] ?? (metaDims.includes(c.name) ? 'dimension' : 'measure')) === 'measure')
        .map(c => c.name);
      const hasTypeEdits = Object.keys(editedTypes).length > 0;

      if (String(node.id).endsWith('-library')) {
        const schemaId = String(node.id).replace(/-library$/, '');
        const getRes = await fetch(`${API}/schemas/${schemaId}`);
        if (!getRes.ok) throw new Error('Schema not found');
        const body = await getRes.json();
        const rec = body.data || body;
        const snap = { ...(rec.library_snapshot || {}) };
        const mergedCols = baseCols.map(c => ({
          ...c,
          description: colDescs[c.name] ?? c.description ?? '',
        }));
        snap.analysis = {
          ...(snap.analysis || {}),
          ...(analysis || {}),
          dataset_summary: summary,
          columns: mergedCols,
        };
        if (hasTypeEdits) {
          snap.dimensions = updatedDims;
          snap.measures = updatedMsrs;
        }
        const putRes = await fetch(`${API}/schemas/${schemaId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ library_snapshot: snap }),
        });
        if (!putRes.ok) throw new Error(await putRes.text());
        onLibraryAnalysisSaved?.(snap.analysis);
      } else {
        await fetch(`${API}/save-dataset-metadata`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            dataset_id: node.id,
            dataset_summary: summary,
            column_descriptions: colDescs,
            ...(hasTypeEdits ? { dimensions: updatedDims, measures: updatedMsrs } : {}),
          }),
        });
      }

      // Reset all dirty state and show confirmation in the triggering section
      setEditedCols({});
      setEditedTypes({});
      setIsEditingDesc(false);
      setIsEditingCols(false);

      if (section === 'desc') {
        setSavedDescAt(Date.now());
        setTimeout(() => setSavedDescAt(null), 3000);
      } else {
        setSavedColsAt(Date.now());
        setTimeout(() => setSavedColsAt(null), 3000);
      }
    } catch (err) {
      console.error('Failed to save metadata:', err);
    } finally {
      setSaving(false);
    }
  }, [node, summary, analysis, editedCols, editedTypes, tableMeta, onLibraryAnalysisSaved]);

  if (!node) {
    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          color: '#9CA3AF',
          fontSize: 13,
          gap: 8,
        }}
      >
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#D1D5DB" strokeWidth="1.5">
          <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
          <polyline points="9 22 9 12 15 12 15 22" />
        </svg>
        <p>Click a node to see details</p>
      </div>
    );
  }

  const columns = analysis?.columns || [];

  return (
    <div style={{ height: '100%', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
      <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px' }}>

        {/* ── Table Description ── */}
        <div style={{ marginBottom: 20 }}>
          <SectionHeader
            label="Table Description"
            isEditing={isEditingDesc}
            isDirty={isDirtyDesc}
            saving={saving}
            savedAt={savedDescAt}
            onEdit={() => setIsEditingDesc(true)}
            onSave={() => handleSave('desc')}
            onCancel={handleCancelDesc}
          />
          {analysis ? (
            isEditingDesc ? (
              <textarea
                value={summary}
                onChange={e => setSummary(e.target.value)}
                placeholder="Add a description of this table…"
                rows={3}
                style={{
                  width: '100%',
                  fontSize: 13,
                  color: '#374151',
                  border: '1px solid #E5E7EB',
                  borderRadius: 8,
                  padding: '8px 10px',
                  outline: 'none',
                  resize: 'vertical',
                  lineHeight: 1.5,
                  backgroundColor: '#FAFAFA',
                  boxSizing: 'border-box',
                }}
                onFocus={e => {
                  e.target.style.borderColor = '#2563EB';
                  e.target.style.backgroundColor = '#fff';
                }}
                onBlur={e => {
                  e.target.style.borderColor = '#E5E7EB';
                  e.target.style.backgroundColor = '#FAFAFA';
                }}
              />
            ) : (
              <p
                style={{
                  fontSize: 13,
                  color: summary ? '#374151' : '#9CA3AF',
                  lineHeight: 1.6,
                  fontStyle: summary ? 'normal' : 'italic',
                }}
              >
                {summary || 'No description added.'}
              </p>
            )
          ) : (
            <p style={{ fontSize: 12, color: '#9CA3AF', fontStyle: 'italic' }}>
              Run AI Analysis in the workflow to generate a description.
            </p>
          )}
        </div>

        {/* ── Column Descriptions ── */}
        {columns.length > 0 && (
          <div style={{ marginBottom: 20, borderTop: '1px solid #F3F4F6', paddingTop: 16 }}>
            <SectionHeader
              label={`Column Descriptions (${columns.length})`}
              isEditing={isEditingCols}
              isDirty={isDirtyCols}
              saving={saving}
              savedAt={savedColsAt}
              onEdit={() => setIsEditingCols(true)}
              onSave={() => handleSave('cols')}
              onCancel={handleCancelCols}
            />

            <div style={{ maxHeight: 322, overflowY: 'auto', paddingRight: 4 }}>
              {columns.map(col => {
                const metaDimsArr = Array.isArray(tableMeta?.dimensions) ? tableMeta.dimensions : [];
                const defaultType = metaDimsArr.includes(col.name) ? 'dimension' : 'measure';
                const colType = editedTypes[col.name] ?? defaultType;
                return (
                  <ColumnRow
                    key={col.name}
                    col={col}
                    editedDesc={editedCols[col.name]}
                    onDescChange={handleColChange}
                    colType={colType}
                    originalType={defaultType}
                    onTypeChange={(type) => handleTypeChange(col.name, type)}
                    isEditing={isEditingCols}
                  />
                );
              })}
            </div>
          </div>
        )}

        {/* ── Table Preview ── */}
        <div style={{ borderTop: '1px solid #F3F4F6', paddingTop: 16 }}>
          <TablePreview
            tableData={tableData}
            meta={tableMeta}
            loading={previewLoading}
            error={previewError}
            onRefresh={onRefreshPreview}
            previewReCreateHref={previewReCreateHref}
          />
        </div>

      </div>
    </div>
  );
}
