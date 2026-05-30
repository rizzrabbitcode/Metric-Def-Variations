import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createEmptyMetric, normalizeMetric } from './metricTypes';

function newId() {
  return crypto.randomUUID();
}

export function useMetricDraft(schemaId) {
  const [metrics, setMetrics] = useState([]);
  const [savedSnapshot, setSavedSnapshot] = useState('[]');
  const [loading, setLoading] = useState(false);
  const [collapsed, setCollapsed] = useState({});
  const [dismissedDuplicates, setDismissedDuplicates] = useState({});
  const focusedEditorRef = useRef(null);

  const API = process.env.REACT_APP_API_URL || 'http://localhost:8000';

  useEffect(() => {
    if (!schemaId) return;
    setLoading(true);
    fetch(`${API}/schemas/${schemaId}/metrics`)
      .then((r) => r.json())
      .then((data) => {
        const normalized = (data.metrics || []).map((m, i) => normalizeMetric(m, i));
        setMetrics(normalized);
        setSavedSnapshot(JSON.stringify(normalized));
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [schemaId, API]);

  const dirtyCount = useMemo(() => {
    try {
      return JSON.stringify(metrics) !== savedSnapshot ? metrics.length : 0;
    } catch {
      return metrics.length;
    }
  }, [metrics, savedSnapshot]);

  const isDirty = dirtyCount > 0;

  const addMetric = useCallback((overrides = {}) => {
    const metric = normalizeMetric(
      createEmptyMetric({
        id: newId(),
        name: 'New Metric',
        source: 'user',
        accepted: true,
        isNew: true,
        sort_order: 0,
        ...overrides,
      })
    );
    setMetrics((prev) => [metric, ...prev.map((m, i) => ({ ...m, sort_order: i + 1 }))]);
    return metric.id;
  }, []);

  const addMetrics = useCallback((items) => {
    const newItems = items.map((m, i) =>
      normalizeMetric(
        {
          ...m,
          id: m.id || newId(),
          source: 'ai',
          accepted: false,
          isNew: true,
          sort_order: i,
        },
        i
      )
    );
    setMetrics((prev) => [
      ...newItems,
      ...prev.map((m, i) => ({ ...m, sort_order: newItems.length + i })),
    ]);
  }, []);

  const updateMetric = useCallback((id, patch) => {
    setMetrics((prev) =>
      prev.map((m) => (m.id === id ? { ...m, ...patch } : m))
    );
  }, []);

  const deleteMetric = useCallback((id) => {
    setMetrics((prev) => prev.filter((m) => m.id !== id));
  }, []);

  const duplicateMetric = useCallback((id) => {
    setMetrics((prev) => {
      const source = prev.find((m) => m.id === id);
      if (!source) return prev;
      const copy = normalizeMetric({
        ...source,
        id: newId(),
        name: `${source.name} (Copy)`,
        source: 'user',
        accepted: true,
        isNew: true,
      });
      const idx = prev.findIndex((m) => m.id === id);
      const next = [...prev];
      next.splice(idx + 1, 0, copy);
      return next.map((m, i) => ({ ...m, sort_order: i }));
    });
  }, []);

  const acceptMetric = useCallback((id) => {
    updateMetric(id, { accepted: true, isNew: false });
  }, [updateMetric]);

  const reorderMetrics = useCallback((fromIndex, toIndex) => {
    setMetrics((prev) => {
      const next = [...prev];
      const [removed] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, removed);
      return next.map((m, i) => ({ ...m, sort_order: i }));
    });
  }, []);

  const toggleCollapse = useCallback((id) => {
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const dismissDuplicate = useCallback((id) => {
    setDismissedDuplicates((prev) => ({ ...prev, [id]: true }));
  }, []);

  const markSaved = useCallback((savedMetrics) => {
    const normalized = savedMetrics.map((m, i) => normalizeMetric(m, i));
    setMetrics(normalized);
    setSavedSnapshot(JSON.stringify(normalized));
  }, []);

  const registerEditor = useCallback((editorApi) => {
    focusedEditorRef.current = editorApi;
  }, []);

  const insertField = useCallback((fieldName, asAggregate = true) => {
    const editor = focusedEditorRef.current;
    const text = asAggregate ? `SUM(${fieldName})` : fieldName;
    if (editor?.insertText) {
      editor.insertText(text);
    }
  }, []);

  return {
    metrics,
    setMetrics,
    loading,
    isDirty,
    dirtyCount,
    collapsed,
    dismissedDuplicates,
    focusedEditorRef,
    addMetric,
    addMetrics,
    updateMetric,
    deleteMetric,
    duplicateMetric,
    acceptMetric,
    reorderMetrics,
    toggleCollapse,
    dismissDuplicate,
    markSaved,
    registerEditor,
    insertField,
  };
}
