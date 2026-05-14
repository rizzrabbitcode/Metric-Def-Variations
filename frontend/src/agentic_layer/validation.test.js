import { validateActionsSafe } from './validation';

describe('create_chart validation', () => {
  test('accepts schema_id, measure_refs, top_k and nullable transform_prompt', () => {
    const payload = {
      actions: [
        {
          type: 'create_chart',
          dimensions: ['country'],
          measures: ['dismissals'],
          schema_id: 'schema-123',
          semantic_source_key: 'source:t20 cricket batsman data',
          measure_refs: [
            { kind: 'semantic_metric', name: 'dismissals' },
          ],
          top_k: { k: 10, by: 'dismissals', order: 'desc' },
          transform_prompt: null,
          position: 'center',
          reasoning: 'Show top dismissal markets',
        },
      ],
      reasoning: 'test',
    };

    const result = validateActionsSafe(payload);
    expect(result.success).toBe(true);
    expect(result.data.actions[0].schema_id).toBe('schema-123');
    expect(result.data.actions[0].semantic_source_key).toBe('source:t20 cricket batsman data');
    expect(result.data.actions[0].top_k.k).toBe(10);
  });
});
