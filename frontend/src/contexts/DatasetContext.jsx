import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';

const API = process.env.REACT_APP_API_URL || 'http://localhost:8000';
const LS_DATASETS_KEY = 'dfuse_dataset_ids';

const DatasetContext = createContext(null);

export function DatasetProvider({ children }) {
  const [datasets, setDatasets] = useState([]);
  const [activeDatasetId, setActiveDatasetId] = useState(null);
  const [pendingRelationships, setPendingRelationships] = useState([]);
  const [confirmedRelationships, setConfirmedRelationships] = useState([]);
  // Skip localStorage sync on the very first render (before restore completes)
  const skipSyncRef = useRef(true);

  // On mount: restore previously uploaded datasets from the backend
  useEffect(() => {
    let savedIds = [];
    try {
      savedIds = JSON.parse(localStorage.getItem(LS_DATASETS_KEY) || '[]');
    } catch {
      savedIds = [];
    }

    if (!savedIds.length) {
      skipSyncRef.current = false;
      return;
    }

    fetch(`${API}/datasets/reload-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataset_ids: savedIds }),
    })
      .then(r => r.json())
      .then(data => {
        const restored = (data.results || [])
          .filter(r => r.restored)
          .map(r => ({
            id: r.dataset_id,
            filename: r.filename,
            rows: r.rows,
            dimensions: r.dimensions || [],
            measures: r.measures || [],
            storageTier: r.storage_tier,
            uploadedAt: new Date().toISOString(),
          }));

        if (restored.length > 0) {
          setDatasets(restored);
          setActiveDatasetId(restored[0].id);
          // Write back only the successfully restored IDs (drops stale ones)
          localStorage.setItem(LS_DATASETS_KEY, JSON.stringify(restored.map(d => d.id)));
        } else {
          localStorage.removeItem(LS_DATASETS_KEY);
        }
      })
      .catch(err => {
        console.warn('Dataset session restore failed:', err);
      })
      .finally(() => {
        skipSyncRef.current = false;
      });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep localStorage in sync whenever the dataset list changes
  useEffect(() => {
    if (skipSyncRef.current) return;
    const ids = datasets.filter(d => !d.isMerged).map(d => d.id);
    if (ids.length > 0) {
      localStorage.setItem(LS_DATASETS_KEY, JSON.stringify(ids));
    } else {
      localStorage.removeItem(LS_DATASETS_KEY);
    }
  }, [datasets]);

  const updateDataset = useCallback((datasetId, updates) => {
    setDatasets(prev => prev.map(d =>
      d.id === datasetId ? { ...d, ...updates } : d
    ));
  }, []);

  const removeDataset = useCallback(async (datasetIdToRemove) => {
    try {
      await fetch(`${API}/datasets/${datasetIdToRemove}`, { method: 'DELETE' });
      setDatasets(prev => {
        const removedEntry = prev.find(d => d.id === datasetIdToRemove);
        const removedFilename = removedEntry?.filename;
        const remaining = prev.filter(d => {
          if (d.id === datasetIdToRemove) return false;
          if (d.isMerged && removedFilename && d.sourceDatasets?.includes(removedFilename)) return false;
          return true;
        });
        const activeStillPresent = remaining.some(d => d.id === activeDatasetId);
        if (!activeStillPresent) {
          const nonMerged = remaining.filter(d => !d.isMerged);
          setActiveDatasetId(nonMerged.length > 0 ? nonMerged[0].id : (remaining.length > 0 ? remaining[0].id : null));
        }
        return remaining;
      });
    } catch (error) {
      console.error('Failed to remove dataset:', error);
    }
  }, [activeDatasetId]);

  const switchDataset = useCallback((newDatasetId) => {
    setActiveDatasetId(newDatasetId);
  }, []);

  const addDatasets = useCallback((newDatasets) => {
    setDatasets(prev => [...prev, ...newDatasets]);
    if (newDatasets.length > 0 && !activeDatasetId) {
      setActiveDatasetId(newDatasets[0].id);
    }
  }, [activeDatasetId]);

  const setMergedDatasets = useCallback((mergedDatasets) => {
    setDatasets(prev => [
      ...prev.filter(d => !d.isMerged),
      ...mergedDatasets,
    ]);
  }, []);

  return (
    <DatasetContext.Provider value={{
      datasets,
      setDatasets,
      activeDatasetId,
      setActiveDatasetId,
      pendingRelationships,
      setPendingRelationships,
      confirmedRelationships,
      setConfirmedRelationships,
      updateDataset,
      removeDataset,
      switchDataset,
      addDatasets,
      setMergedDatasets,
    }}>
      {children}
    </DatasetContext.Provider>
  );
}

export function useDatasets() {
  const ctx = useContext(DatasetContext);
  if (!ctx) throw new Error('useDatasets must be used within a DatasetProvider');
  return ctx;
}
