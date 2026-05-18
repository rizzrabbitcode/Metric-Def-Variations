import React, { useState } from 'react';
import {
  Database,
  CheckCircle,
  AlertCircle,
  Loader2,
  ChevronRight,
  Table2,
  Filter,
  ArrowLeft,
} from 'lucide-react';

const API = process.env.REACT_APP_API_URL || 'http://localhost:8000';

// ---------------------------------------------------------------------------
// Step indicator
// ---------------------------------------------------------------------------

function StepBar({ current }) {
  const steps = ['Connect', 'Select table', 'Import'];
  return (
    <div className="flex items-center gap-2 mb-5">
      {steps.map((label, i) => (
        <React.Fragment key={i}>
          <div className="flex items-center gap-1.5">
            <div
              className="w-5 h-5 rounded-full flex items-center justify-center text-xs font-bold"
              style={{
                backgroundColor: i <= current ? '#4F46E5' : '#E5E7EB',
                color: i <= current ? '#FFFFFF' : '#9CA3AF',
              }}
            >
              {i < current ? '✓' : i + 1}
            </div>
            <span
              className="text-xs font-medium"
              style={{ color: i <= current ? '#4F46E5' : '#9CA3AF' }}
            >
              {label}
            </span>
          </div>
          {i < steps.length - 1 && (
            <div
              className="flex-1 h-px"
              style={{ backgroundColor: i < current ? '#4F46E5' : '#E5E7EB' }}
            />
          )}
        </React.Fragment>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Table card in selection step
// ---------------------------------------------------------------------------

function TableCard({ table, selected, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full text-left rounded-xl p-3 transition-colors"
      style={{
        border: `1.5px solid ${selected ? '#4F46E5' : '#E5E7EB'}`,
        backgroundColor: selected ? '#EEF2FF' : '#FAFAFA',
      }}
    >
      <div className="flex items-start gap-2">
        <Table2 size={14} style={{ color: '#4F46E5', marginTop: 2, flexShrink: 0 }} />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-gray-800 truncate">{table.table_name}</p>
          <p className="text-xs text-gray-500 mt-0.5">
            {table.row_count_estimate != null
              ? `~${table.row_count_estimate.toLocaleString()} rows`
              : 'Row count unknown'}
            {' · '}
            {table.columns?.length ?? 0} columns
          </p>
          {table.columns && table.columns.length > 0 && (
            <p className="text-xs text-gray-400 mt-0.5 truncate">
              {table.columns.slice(0, 5).map(c => c.name).join(', ')}
              {table.columns.length > 5 ? ` +${table.columns.length - 5} more` : ''}
            </p>
          )}
        </div>
      </div>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export default function DBConnectFlow({ onDatasetImported, showToast }) {
  const [step, setStep] = useState(0);

  // Step 0 — connection form state
  const [dbType, setDbType] = useState('postgresql');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('5432');
  const [database, setDatabase] = useState('');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');

  // Step 1 — table selection state
  const [sessionToken, setSessionToken] = useState(null);
  const [tables, setTables] = useState([]);
  const [selectedTable, setSelectedTable] = useState(null);
  const [queryFilter, setQueryFilter] = useState('');
  const [showFilter, setShowFilter] = useState(false);

  // Async state
  const [connecting, setConnecting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState(null);

  // ---------------------------------------------------------------------------
  // Step 0 → 1: connect and list tables
  // ---------------------------------------------------------------------------

  const handleConnect = async () => {
    setError(null);
    if (!host || !database || !user) {
      setError('Please fill in host, database name, and username.');
      return;
    }
    setConnecting(true);
    try {
      const res = await fetch(`${API}/db/connect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          db_type: dbType,
          host,
          port: parseInt(port, 10) || (dbType === 'postgresql' ? 5432 : 3306),
          database,
          user,
          password,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || res.statusText);
      setSessionToken(data.session_token);
      setTables(data.tables || []);
      setStep(1);
    } catch (err) {
      setError(err.message || 'Connection failed. Check your credentials.');
    } finally {
      setConnecting(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Step 1 → 2: import selected table
  // ---------------------------------------------------------------------------

  const handleImport = async () => {
    if (!selectedTable) {
      setError('Please select a table to import.');
      return;
    }
    setError(null);
    setImporting(true);
    try {
      const res = await fetch(`${API}/db/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_token: sessionToken,
          table_name: selectedTable.table_name,
          query_filter: queryFilter.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || res.statusText);
      showToast?.(`Table '${selectedTable.table_name}' imported via DuckDB`, 'success');
      onDatasetImported?.(data);
    } catch (err) {
      setError(err.message || 'Import failed. Please try again.');
      setImporting(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Render — Step 0: connection form
  // ---------------------------------------------------------------------------

  if (step === 0) {
    return (
      <div className="flex flex-col gap-4">
        {/* Header */}
        <div
          className="flex items-center gap-2 rounded-lg px-3 py-2.5"
          style={{ backgroundColor: '#EEF2FF', border: '1px solid #C7D2FE' }}
        >
          <Database size={16} style={{ color: '#4F46E5' }} />
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold text-gray-700">Database Connector</p>
            <p className="text-xs text-gray-500">
              Tables are converted to Parquet via DuckDB — up to 300 MB
            </p>
          </div>
        </div>

        <StepBar current={0} />

        {/* DB type chips */}
        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1">Database type</label>
          <div className="flex gap-2">
            {['postgresql', 'mysql'].map(type => (
              <button
                key={type}
                type="button"
                onClick={() => {
                  setDbType(type);
                  setPort(type === 'postgresql' ? '5432' : '3306');
                }}
                className="px-4 py-1.5 rounded-full text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: dbType === type ? '#4F46E5' : '#F3F4F6',
                  color: dbType === type ? '#FFFFFF' : '#374151',
                  border: `1px solid ${dbType === type ? '#4F46E5' : '#E5E7EB'}`,
                }}
              >
                {type === 'postgresql' ? 'PostgreSQL' : 'MySQL'}
              </button>
            ))}
          </div>
        </div>

        {/* Connection fields */}
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <label className="block text-xs font-medium text-gray-700 mb-1">Host</label>
            <input
              type="text"
              value={host}
              onChange={e => setHost(e.target.value)}
              placeholder="localhost or db.example.com"
              className="w-full text-sm rounded-lg px-3 py-2 outline-none"
              style={{ border: '1.5px solid #D1D5DB', color: '#111827', backgroundColor: '#FFFFFF' }}
              onFocus={e => { e.currentTarget.style.borderColor = '#4F46E5'; }}
              onBlur={e => { e.currentTarget.style.borderColor = '#D1D5DB'; }}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">Port</label>
            <input
              type="number"
              value={port}
              onChange={e => setPort(e.target.value)}
              className="w-full text-sm rounded-lg px-3 py-2 outline-none"
              style={{ border: '1.5px solid #D1D5DB', color: '#111827', backgroundColor: '#FFFFFF' }}
              onFocus={e => { e.currentTarget.style.borderColor = '#4F46E5'; }}
              onBlur={e => { e.currentTarget.style.borderColor = '#D1D5DB'; }}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">Database name</label>
            <input
              type="text"
              value={database}
              onChange={e => setDatabase(e.target.value)}
              placeholder="my_database"
              className="w-full text-sm rounded-lg px-3 py-2 outline-none"
              style={{ border: '1.5px solid #D1D5DB', color: '#111827', backgroundColor: '#FFFFFF' }}
              onFocus={e => { e.currentTarget.style.borderColor = '#4F46E5'; }}
              onBlur={e => { e.currentTarget.style.borderColor = '#D1D5DB'; }}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">Username</label>
            <input
              type="text"
              value={user}
              onChange={e => setUser(e.target.value)}
              placeholder="postgres"
              className="w-full text-sm rounded-lg px-3 py-2 outline-none"
              style={{ border: '1.5px solid #D1D5DB', color: '#111827', backgroundColor: '#FFFFFF' }}
              onFocus={e => { e.currentTarget.style.borderColor = '#4F46E5'; }}
              onBlur={e => { e.currentTarget.style.borderColor = '#D1D5DB'; }}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">Password</label>
            <input
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full text-sm rounded-lg px-3 py-2 outline-none"
              style={{ border: '1.5px solid #D1D5DB', color: '#111827', backgroundColor: '#FFFFFF' }}
              onFocus={e => { e.currentTarget.style.borderColor = '#4F46E5'; }}
              onBlur={e => { e.currentTarget.style.borderColor = '#D1D5DB'; }}
            />
          </div>
        </div>

        <p className="text-xs text-gray-400">
          Credentials are held in server memory for 30 minutes only — never stored to disk.
        </p>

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
          onClick={handleConnect}
          disabled={connecting}
          className="w-full py-2.5 rounded-lg text-sm font-semibold text-white flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
          style={{ backgroundColor: '#4F46E5' }}
        >
          {connecting ? (
            <>
              <Loader2 size={15} className="animate-spin" />
              Connecting…
            </>
          ) : (
            <>
              <Database size={15} />
              Connect
            </>
          )}
        </button>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // Render — Step 1: table selection
  // ---------------------------------------------------------------------------

  return (
    <div className="flex flex-col gap-4">
      {/* Header */}
      <div
        className="flex items-center gap-2 rounded-lg px-3 py-2.5"
        style={{ backgroundColor: '#F0FDF4', border: '1px solid #A7F3D0' }}
      >
        <CheckCircle size={14} style={{ color: '#059669' }} />
        <p className="text-xs font-semibold text-gray-700">
          Connected to <span className="text-indigo-600">{database}</span> ({dbType})
          — {tables.length} tables found
        </p>
      </div>

      <StepBar current={1} />

      {/* Table list */}
      <div className="flex flex-col gap-2 max-h-56 overflow-y-auto pr-1">
        {tables.length === 0 ? (
          <p className="text-sm text-gray-500 text-center py-4">No tables found in this database.</p>
        ) : (
          tables.map(table => (
            <TableCard
              key={table.table_name}
              table={table}
              selected={selectedTable?.table_name === table.table_name}
              onClick={() => setSelectedTable(table)}
            />
          ))
        )}
      </div>

      {/* Optional row filter */}
      {selectedTable && (
        <div>
          <button
            type="button"
            onClick={() => setShowFilter(f => !f)}
            className="flex items-center gap-1.5 text-xs text-indigo-600 font-medium"
          >
            <Filter size={12} />
            {showFilter ? 'Hide filter' : 'Add row filter (optional)'}
          </button>
          {showFilter && (
            <div className="mt-2">
              <label className="block text-xs font-medium text-gray-700 mb-1">
                WHERE clause (without "WHERE")
              </label>
              <input
                type="text"
                value={queryFilter}
                onChange={e => setQueryFilter(e.target.value)}
                placeholder={`e.g. created_at > '2024-01-01'`}
                className="w-full text-sm rounded-lg px-3 py-2 outline-none font-mono"
                style={{ border: '1.5px solid #D1D5DB', color: '#111827', backgroundColor: '#FFFFFF' }}
                onFocus={e => { e.currentTarget.style.borderColor = '#4F46E5'; }}
                onBlur={e => { e.currentTarget.style.borderColor = '#D1D5DB'; }}
              />
              <p className="text-xs text-gray-400 mt-1">
                Only matching rows will be imported. Leave blank to import all rows.
              </p>
            </div>
          )}
        </div>
      )}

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
        disabled={importing || !selectedTable}
        className="w-full py-2.5 rounded-lg text-sm font-semibold text-white flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
        style={{ backgroundColor: selectedTable ? '#4F46E5' : '#9CA3AF' }}
      >
        {importing ? (
          <>
            <Loader2 size={15} className="animate-spin" />
            Converting to Parquet…
          </>
        ) : (
          <>
            <ChevronRight size={15} />
            {selectedTable ? `Import '${selectedTable.table_name}'` : 'Select a table above'}
          </>
        )}
      </button>

      <button
        type="button"
        onClick={() => { setStep(0); setSelectedTable(null); setError(null); }}
        disabled={importing}
        className="flex items-center justify-center gap-1 w-full py-2 rounded-lg text-sm font-medium text-gray-500"
      >
        <ArrowLeft size={14} />
        Change connection
      </button>
    </div>
  );
}
