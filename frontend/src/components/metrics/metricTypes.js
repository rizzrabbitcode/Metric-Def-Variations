export const FORMAT_OPTIONS = ['number', 'currency', 'percentage', 'decimal'];

export const FORMAT_LABELS = {
  number: 'Number',
  currency: 'Currency',
  percentage: 'Percentage',
  decimal: 'Decimal',
};

export const FORMAT_SYMBOLS = {
  number: '#',
  currency: '$',
  percentage: '%',
  decimal: '.0',
};

export const TIME_GRAINS = [
  { value: null, label: 'None' },
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'quarter', label: 'Quarter' },
  { value: 'year', label: 'Year' },
];

export const AGGREGATIONS = [
  { value: 'sum', label: 'Sum' },
  { value: 'avg', label: 'Average' },
  { value: 'count', label: 'Count' },
  { value: 'min', label: 'Min' },
  { value: 'max', label: 'Max' },
  { value: 'custom', label: 'Custom' },
];

export const FILTER_OPERATORS = [
  { value: '=', label: '=' },
  { value: '!=', label: '!=' },
  { value: '>', label: '>' },
  { value: '<', label: '<' },
  { value: '>=', label: '>=' },
  { value: '<=', label: '<=' },
  { value: 'contains', label: 'contains' },
];

export const METRIC_FUNCTIONS = ['SUM', 'AVG', 'MIN', 'MAX', 'COUNT'];

export const STATUS_COLORS = {
  draft: '#9CA3AF',
  valid: '#10B981',
  warning: '#F59E0B',
  error: '#EF4444',
};

export function inferAggregation(expression) {
  if (!expression) return 'custom';
  const upper = expression.toUpperCase();
  if (upper.includes('COUNT(')) return 'count';
  if (upper.includes('AVG(')) return 'avg';
  if (upper.includes('MIN(')) return 'min';
  if (upper.includes('MAX(')) return 'max';
  if (upper.includes('SUM(')) return 'sum';
  return 'custom';
}

export function createEmptyMetric(overrides = {}) {
  return {
    id: overrides.id,
    name: '',
    description: '',
    expression: '',
    format: 'number',
    source: 'user',
    status: 'draft',
    aggregation: 'custom',
    time_grain: null,
    filters: [],
    sort_order: 0,
    accepted: true,
    ...overrides,
  };
}

export function normalizeMetric(raw, index = 0) {
  return {
    ...createEmptyMetric(),
    ...raw,
    filters: Array.isArray(raw.filters) ? raw.filters : [],
    aggregation: raw.aggregation || inferAggregation(raw.expression),
    accepted: raw.accepted !== undefined ? raw.accepted : raw.source !== 'ai',
    sort_order: raw.sort_order ?? index,
    status: raw.status || 'draft',
  };
}

export function isDateColumn(col) {
  const type = (col.type || '').toLowerCase();
  const name = (col.name || '').toLowerCase();
  if (type.includes('date') || type.includes('time') || type.includes('datetime')) return true;
  return /date|time|created|closed|updated|timestamp/.test(name);
}

export function isNumericColumn(col) {
  if (col.col_type === 'measure') return true;
  const type = (col.type || '').toLowerCase();
  return ['int64', 'float64', 'int32', 'float32', 'int', 'float', 'number'].some((t) => type.includes(t));
}

export function classifyColumns(columns = []) {
  const measures = [];
  const dimensions = [];
  const dates = [];

  columns.forEach((col) => {
    if (isDateColumn(col)) {
      dates.push(col);
    } else if (isNumericColumn(col)) {
      measures.push(col);
    } else {
      dimensions.push(col);
    }
  });

  return { measures, dimensions, dates };
}
