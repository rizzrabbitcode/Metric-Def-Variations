import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, FileText, Plug, AlertCircle } from 'lucide-react';

const API = process.env.REACT_APP_API_URL || 'http://localhost:8000';

function formatDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatCount(n) {
  if (!n) return '—';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'k';
  return n.toLocaleString();
}

/** Library rows with file_count === 1 (same connect API as SchemaPicker). */
export default function DatasetPicker({ user, onConnected, showToast, onRelationshipsConnected }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [connecting, setConnecting] = useState(null);

  useEffect(() => {
    if (!user?.id) return;
    setLoading(true);
    fetch(`${API}/schemas?user_id=${encodeURIComponent(user.id)}`)
      .then(r => r.ok ? r.json() : { data: [] })
      .then(data => {
        const list = (data.data || []).filter(s => Number(s.file_count) === 1);
        setRows(list);
      })
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  }, [user?.id]);

  const filtered = rows.filter(s =>
    !search || s.name?.toLowerCase().includes(search.toLowerCase())
  );

  const handleConnect = async (schema) => {
    setConnecting(schema.id);
    try {
      const res = await fetch(`${API}/schemas/${schema.id}/connect`, { method: 'POST' });
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.detail || `HTTP ${res.status}`);
      }

      if (!data.success) {
        const missing = data.missing_files || [];
        const files = missing.join(', ');
        const hint = data.expected_norm ? ` (${data.expected_norm})` : '';
        const msg = data.reason === 'dataset_not_loaded_in_session'
          ? (
              missing.length === 1
                ? `Library file not loaded in this canvas session. Upload and reconnect: ${files}${hint}`
                : `Library files not loaded in this canvas session. Upload and reconnect: ${files}${hint}`
            )
          : (
              missing.length === 1
                ? `Upload this file on the canvas first, then connect: ${files}${hint}`
                : `Upload these CSV files on the canvas first, then connect: ${files}${hint}`
            );
        showToast?.(msg, 'error');
        return;
      }

      onRelationshipsConnected?.(data.resolved_relationships || [], data.source_datasets || []);
      onConnected?.(schema.name, schema.id);
    } catch (err) {
      showToast?.(err.message, 'error');
    } finally {
      setConnecting(null);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col gap-3">
        {[1, 2].map(i => (
          <div key={i} className="rounded-xl border border-gray-200 animate-pulse" style={{ height: 80, backgroundColor: '#F3F4F6' }} />
        ))}
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-10 gap-3 text-center">
        <div className="w-12 h-12 rounded-full flex items-center justify-center" style={{ backgroundColor: '#ECFDF5' }}>
          <Plug size={20} style={{ color: '#9CA3AF' }} />
        </div>
        <p className="text-sm font-semibold text-gray-700">No datasets in your library</p>
        <p className="text-xs text-gray-400 max-w-[220px]">
          Add a CSV from Data Library to save quality checks and AI metadata, then connect it here.
        </p>
        <button
          type="button"
          onClick={() => navigate('/library/datasets/new')}
          className="mt-1 text-xs font-medium text-emerald-600 hover:underline"
        >
          Add dataset in Data Library →
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
        <input
          type="text"
          placeholder="Search datasets…"
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="w-full pl-8 pr-3 py-1.5 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
        />
      </div>

      <div className="flex flex-col gap-2 max-h-80 overflow-y-auto">
        {filtered.length === 0 ? (
          <p className="text-xs text-center text-gray-400 py-4">No datasets match "{search}"</p>
        ) : (
          filtered.map(schema => (
            <DatasetPickerTile
              key={schema.id}
              schema={schema}
              connecting={connecting === schema.id}
              onConnect={() => handleConnect(schema)}
            />
          ))
        )}
      </div>

      <button
        type="button"
        onClick={() => navigate('/library/datasets/new')}
        className="text-xs text-emerald-600 hover:underline text-center mt-1"
      >
        + Add dataset in Data Library
      </button>
    </div>
  );
}

function DatasetPickerTile({ schema, connecting, onConnect }) {
  return (
    <div
      className="flex flex-col gap-2 rounded-xl border p-3 bg-white transition-shadow hover:shadow-sm"
      style={{ borderColor: '#E5E7EB' }}
    >
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0" style={{ backgroundColor: '#ECFDF5' }}>
          <FileText size={14} style={{ color: '#059669' }} />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-gray-800 truncate">{schema.name}</p>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="text-xs text-gray-400">{formatDate(schema.created_at)}</span>
            {schema.record_count > 0 && (
              <span className="text-xs text-gray-400">· {formatCount(schema.record_count)} rows</span>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onConnect}
          disabled={connecting}
          className="text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors disabled:opacity-40 flex-shrink-0"
          style={{
            backgroundColor: '#059669',
            color: '#fff',
          }}
        >
          {connecting ? (
            <span className="flex items-center gap-1">
              <span className="w-3 h-3 border border-white border-t-transparent rounded-full animate-spin inline-block" />
              …
            </span>
          ) : 'Connect'}
        </button>
      </div>

      <div className="flex items-center gap-1.5 text-xs text-emerald-800 bg-emerald-50 rounded-lg px-2.5 py-1.5">
        <AlertCircle size={11} />
        <span>
          Upload the same CSV on the canvas (source file:{' '}
          <span className="font-mono font-medium">{schema.library_snapshot?.source_filename || '—'}</span>
          ), then Connect to restore saved metadata.
        </span>
      </div>
    </div>
  );
}
