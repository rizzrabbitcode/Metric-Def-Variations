import { useCallback, useEffect, useRef, useState } from 'react';

const API = process.env.REACT_APP_API_URL || 'http://localhost:8000';

export function useMetricPreview({
  schemaId,
  datasetId,
  expression,
  filters,
  timeGrain,
  breakdownDimension,
  format,
  enabled = true,
}) {
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const debounceRef = useRef(null);

  const fetchPreview = useCallback(async () => {
    if (!enabled || !schemaId || !expression?.trim()) {
      setPreview(null);
      setError('');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`${API}/schemas/${schemaId}/metrics/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expression,
          dataset_id: datasetId,
          filters,
          time_grain: timeGrain,
          breakdown_dimension: breakdownDimension,
          format,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || 'Preview unavailable');
        setPreview(null);
      } else {
        setPreview(data);
        setError(data.error || '');
      }
    } catch (e) {
      setError(e.message);
      setPreview(null);
    } finally {
      setLoading(false);
    }
  }, [schemaId, datasetId, expression, filters, timeGrain, breakdownDimension, format, enabled]);

  useEffect(() => {
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(fetchPreview, 500);
    return () => clearTimeout(debounceRef.current);
  }, [fetchPreview]);

  return { preview, loading, error, refresh: fetchPreview };
}
