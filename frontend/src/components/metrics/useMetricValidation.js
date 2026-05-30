import { useCallback, useEffect, useRef, useState } from 'react';

const API = process.env.REACT_APP_API_URL || 'http://localhost:8000';

export function useMetricValidation({ schemaId, datasetId, expression, existingMetrics }) {
  const [validating, setValidating] = useState(false);
  const [result, setResult] = useState({
    valid: true,
    errors: [],
    warnings: [],
    suggestions: [],
  });
  const debounceRef = useRef(null);

  const validate = useCallback(async (expr) => {
    if (!schemaId || !expr?.trim()) {
      setResult({ valid: true, errors: [], warnings: [], suggestions: [] });
      return;
    }
    setValidating(true);
    try {
      const res = await fetch(`${API}/schemas/${schemaId}/metrics/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expression: expr,
          dataset_id: datasetId,
          existing_metrics: existingMetrics,
        }),
      });
      const data = await res.json();
      setResult({
        valid: data.valid ?? false,
        errors: data.errors || [],
        warnings: data.warnings || [],
        suggestions: data.suggestions || [],
      });
    } catch {
      setResult({ valid: true, errors: [], warnings: [], suggestions: [] });
    } finally {
      setValidating(false);
    }
  }, [schemaId, datasetId, existingMetrics]);

  useEffect(() => {
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => validate(expression), 300);
    return () => clearTimeout(debounceRef.current);
  }, [expression, validate]);

  return { ...result, validating, revalidate: validate };
}

export function useSimilarMetrics({ schemaId, name, expression, enabled = true }) {
  const [similar, setSimilar] = useState([]);
  const debounceRef = useRef(null);

  useEffect(() => {
    if (!enabled || !schemaId || (!name && !expression)) {
      setSimilar([]);
      return;
    }
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`${API}/schemas/${schemaId}/metrics/similar`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, expression }),
        });
        const data = await res.json();
        setSimilar(data.similar || []);
      } catch {
        setSimilar([]);
      }
    }, 400);
    return () => clearTimeout(debounceRef.current);
  }, [schemaId, name, expression, enabled]);

  return similar;
}
