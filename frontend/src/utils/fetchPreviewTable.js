const API = process.env.REACT_APP_API_URL || 'http://localhost:8000';

/** Max rows persisted on library/schema save for offline table preview. */
export const PREVIEW_ROW_CAP = 50;

/**
 * Fetches a bounded sample of table rows via POST /charts (same as visualize page).
 * @param {string} datasetId
 * @param {string[]} dimensions
 * @param {string[]} measures
 * @returns {{ preview_table: object[], preview_truncated: boolean }}
 */
export async function fetchPreviewTable(datasetId, dimensions = [], measures = []) {
  const allCols = [...(dimensions || []), ...(measures || [])];
  if (!datasetId || allCols.length === 0) {
    return { preview_table: [], preview_truncated: false };
  }
  try {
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
    if (!chartRes.ok) return { preview_table: [], preview_truncated: false };
    const chartData = await chartRes.json();
    const table = Array.isArray(chartData.table) ? chartData.table : [];
    const truncated = table.length > PREVIEW_ROW_CAP;
    return {
      preview_table: table.slice(0, PREVIEW_ROW_CAP),
      preview_truncated: truncated,
    };
  } catch {
    return { preview_table: [], preview_truncated: false };
  }
}
