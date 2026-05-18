/**
 * Validation Module
 * Zod schemas for validating agent actions and responses
 */

import { z } from 'zod';
import { ACTION_TYPES, POSITION_TYPES } from './types';

/**
 * Schema for create_chart action
 */
export const CreateChartActionSchema = z.object({
  type: z.literal(ACTION_TYPES.CREATE_CHART),
  // user_request drives /smart-chart — must be preserved through validation
  user_request: z.string().optional(),
  // dataset_id pins the chart to a specific dataset (forwarded to /smart-chart)
  dataset_id: z.string().optional(),
  // dimensions/measures are now hint fields when user_request is present
  dimensions: z.array(z.string()).optional(),
  measures: z.array(z.string()).optional(),
  top_k: z.object({
    k: z.number(),
    by: z.string().optional(),
    order: z.enum(['asc', 'desc']).optional(),
  }).optional(),
  chartType: z.string().optional(),
  position: z.enum([
    POSITION_TYPES.CENTER,
    POSITION_TYPES.RIGHT_OF_CHART,
    POSITION_TYPES.BELOW_CHART,
    POSITION_TYPES.AUTO
  ]),
  referenceChartId: z.string().optional(),
  agg: z.string().optional(),
  filters: z.record(z.array(z.string())).optional(),
  sort_order: z.string().optional(),
  transform_prompt: z.string().nullable().optional(),
  reasoning: z.string()
});

/**
 * Schema for create_insight action
 */
export const CreateInsightActionSchema = z.object({
  type: z.literal(ACTION_TYPES.CREATE_INSIGHT),
  text: z.string().min(1, "Insight text cannot be empty"),
  position: z.enum([
    POSITION_TYPES.CENTER,
    POSITION_TYPES.RIGHT_OF_CHART,
    POSITION_TYPES.BELOW_CHART
  ]),
  referenceChartId: z.string().optional(),
  reasoning: z.string()
});

/**
 * Schema for create_kpi action
 * Supports pre-computed values from agent planning (eliminates extra API calls)
 */
export const CreateKPIActionSchema = z.object({
  type: z.literal(ACTION_TYPES.CREATE_KPI),
  query: z.string().min(1, "KPI query cannot be empty"),
  value: z.number().optional(),  // Pre-computed value
  formatted_value: z.string().optional(),  // Pre-computed formatted value
  explanation: z.string().optional(),  // Pre-computed explanation
  position: z.enum([
    POSITION_TYPES.CENTER,
    POSITION_TYPES.RIGHT_OF_CHART,
    POSITION_TYPES.BELOW_CHART
  ]),
  reasoning: z.string()
});

/**
 * Schema for generate_chart_insights action
 */
export const GenerateChartInsightsSchema = z.object({
  type: z.literal(ACTION_TYPES.GENERATE_CHART_INSIGHTS),
  chartId: z.string(),
  position: z.enum([
    POSITION_TYPES.RIGHT_OF_CHART,
    POSITION_TYPES.BELOW_CHART,
    POSITION_TYPES.CENTER
  ]),
  userContext: z.string().optional(),
  reasoning: z.string()
});

/**
 * Schema for ai_query action
 */
export const AIQuerySchema = z.object({
  type: z.literal(ACTION_TYPES.AI_QUERY),
  query: z.string().min(1, "Query cannot be empty"),
  chartId: z.string().optional(),
  position: z.enum([
    POSITION_TYPES.CENTER,
    POSITION_TYPES.RIGHT_OF_CHART,
    POSITION_TYPES.BELOW_CHART
  ]),
  reasoning: z.string()
});

/**
 * Schema for show_table action
 */
export const ShowTableSchema = z.object({
  type: z.literal(ACTION_TYPES.SHOW_TABLE),
  chartId: z.string(),
  reasoning: z.string()
});

/**
 * Schema for create_dashboard action
 * Creates a complete dashboard with multiple coordinated elements
 */
export const CreateDashboardActionSchema = z.object({
  type: z.literal(ACTION_TYPES.CREATE_DASHBOARD),
  dashboardType: z.enum(['sales', 'executive', 'operations', 'analysis', 'general', 'unified']).optional(),
  layoutStrategy: z.enum(['grid', 'hero', 'flow', 'comparison', 'kpi-dashboard']).optional(),
  elements: z.array(z.object({
    type: z.enum(['chart', 'kpi', 'insight']),
    // user_request drives /smart-chart for individual dashboard elements
    user_request: z.string().optional(),
    datasetId: z.string().optional(),
    dimensions: z.array(z.string()).optional(),
    measures: z.array(z.string()).optional(),
    query: z.string().optional(),
    value: z.number().optional(),
    formatted_value: z.string().optional(),
    text: z.string().optional(),
    chartType: z.string().optional(),
    top_k: z.object({
      k: z.number(),
      by: z.string().optional(),
      order: z.enum(['asc', 'desc']).optional(),
    }).optional(),
    agg: z.string().optional(),
    filters: z.record(z.array(z.string())).optional(),
    sort_order: z.string().optional(),
    transform_prompt: z.string().nullable().optional(),
    reasoning: z.string().optional()
  })),
  analyses_detail: z.array(z.object({
    question:    z.string(),
    insight:     z.string().optional(),
    python_code: z.string().optional(),
    chart_type:  z.string().optional(),
    success:     z.boolean().optional(),
  })).optional(),
  reasoning: z.string()
});

/**
 * Schema for arrange_elements action
 * Rearranges existing elements using intelligent layout
 */
export const ArrangeElementsActionSchema = z.object({
  type: z.literal(ACTION_TYPES.ARRANGE_ELEMENTS),
  elementIds: z.array(z.string()).optional(),
  strategy: z.enum(['grid', 'hero', 'flow', 'comparison', 'optimize', 'kpi-dashboard']),
  reasoning: z.string()
});

/**
 * Schema for organize_canvas action
 * Organizes canvas using rule-based layout (0 API calls)
 */
export const OrganizeCanvasSchema = z.object({
  type: z.literal(ACTION_TYPES.ORGANIZE_CANVAS),
  strategy: z.enum(['grid', 'hero', 'flow', 'comparison', 'kpi-dashboard', 'auto']).optional(),
  reasoning: z.string()
});

/**
 * Schema for semantic_grouping action
 * Groups charts by semantic intent
 */
export const SemanticGroupingSchema = z.object({
  type: z.literal(ACTION_TYPES.SEMANTIC_GROUPING),
  grouping_intent: z.string().min(1, "Grouping intent required"), // e.g., "funnel stage", "region", "metric type"
  create_zones: z.boolean().optional(),
  reasoning: z.string()
});

/**
 * Schema for create_shape action (drawing)
 */
export const CreateShapeSchema = z.object({
  type: z.literal(ACTION_TYPES.CREATE_SHAPE),
  shapeType: z.enum(['rectangle', 'circle', 'line', 'sticky_note']),
  target: z.string().optional(),
  color: z.string().optional(),
  style: z.enum(['solid', 'dashed']).optional(),
  text: z.string().optional(),
  reasoning: z.string()
});

/**
 * Schema for create_arrow action (drawing)
 */
export const CreateArrowSchema = z.object({
  type: z.literal(ACTION_TYPES.CREATE_ARROW),
  from: z.string(), // element id or position
  to: z.string(), // element id or position
  label: z.string().optional(),
  reasoning: z.string()
});

/**
 * Schema for create_text action (drawing)
 */
export const CreateTextSchema = z.object({
  type: z.literal(ACTION_TYPES.CREATE_TEXT),
  text: z.string().min(1, "Text content required"),
  position: z.enum(['center', 'top', 'bottom']).optional(),
  fontSize: z.enum(['large', 'medium', 'small']).optional(),
  reasoning: z.string()
});

/**
 * Schema for highlight_element action (drawing)
 */
export const HighlightElementSchema = z.object({
  type: z.literal(ACTION_TYPES.HIGHLIGHT_ELEMENT),
  targetId: z.string().min(1, "Target element ID required"),
  highlightType: z.enum(['box', 'background', 'glow']).optional(),
  color: z.string().optional(),
  reasoning: z.string()
});

/**
 * Schema for move_shape action (spatial manipulation)
 * Moves an existing shape to an absolute (x, y) position on the canvas.
 */
export const MoveShapeSchema = z.object({
  type: z.literal(ACTION_TYPES.MOVE_SHAPE),
  shapeId: z.string().min(1, "Shape ID required"),
  x: z.number(),
  y: z.number(),
  reasoning: z.string()
});

/**
 * Schema for highlight_shape action (spatial manipulation)
 * Selects a shape and zooms the viewport to it.
 */
export const HighlightShapeSchema = z.object({
  type: z.literal(ACTION_TYPES.HIGHLIGHT_SHAPE),
  shapeId: z.string().min(1, "Shape ID required"),
  title: z.string().optional(),
  reasoning: z.string()
});

/**
 * Schema for align_shapes action (spatial manipulation)
 * Aligns 2+ shapes along a shared axis using TLDraw's alignShapes API.
 */
export const AlignShapesSchema = z.object({
  type: z.literal(ACTION_TYPES.ALIGN_SHAPES),
  shapeIds: z.array(z.string()).min(2, "At least 2 shapes required to align"),
  alignment: z.enum(['left', 'right', 'top', 'bottom', 'center', 'center-horizontal', 'center-vertical', 'middle']),
  reasoning: z.string()
});

/**
 * Schema for distribute_shapes action (spatial manipulation)
 * Evenly distributes 3+ shapes along an axis using TLDraw's distributeShapes API.
 */
export const DistributeShapesSchema = z.object({
  type: z.literal(ACTION_TYPES.DISTRIBUTE_SHAPES),
  shapeIds: z.array(z.string()).min(3, "At least 3 shapes required to distribute"),
  direction: z.enum(['horizontal', 'vertical']),
  reasoning: z.string()
});

/**
 * Schema for smart_place action (spatial manipulation)
 * Finds a non-overlapping position on the canvas using AABB collision detection.
 */
export const SmartPlaceSchema = z.object({
  type: z.literal(ACTION_TYPES.SMART_PLACE),
  suggestedX: z.number(),
  suggestedY: z.number(),
  width: z.number().optional(),
  height: z.number().optional(),
  reasoning: z.string()
});

/**
 * Schema for create_analysis_path action.
 * Emitted by /analysis-path SSE endpoint — carries pre-executed steps ready for canvas rendering.
 */
export const CreateAnalysisPathSchema = z.object({
  type: z.literal(ACTION_TYPES.CREATE_ANALYSIS_PATH),
  narrative: z.string(),
  steps: z.array(z.object({
    step_id:       z.number(),
    step_type:     z.enum(['metric_summary', 'dimension_breakdown', 'time_comparison', 'driver_analysis', 'insight_note']),
    title:         z.string(),
    // metric_summary fields
    kpi_value:     z.number().optional(),
    kpi_formatted: z.string().optional(),
    kpi_delta:     z.string().nullable().optional(),
    // chart step fields
    chart_type:    z.string().optional(),
    datasetId:     z.string().optional(),
    dimensions:    z.array(z.string()).optional(),
    measures:      z.array(z.string()).optional(),
    // insight_note fields
    content:       z.string().optional(),
  })),
  reasoning: z.string().optional(),
});

/**
 * Union schema for any agent action
 */
export const AgentActionSchema = z.union([
  CreateChartActionSchema,
  CreateInsightActionSchema,
  CreateKPIActionSchema,
  GenerateChartInsightsSchema,
  AIQuerySchema,
  ShowTableSchema,
  CreateDashboardActionSchema,
  ArrangeElementsActionSchema,
  OrganizeCanvasSchema,
  SemanticGroupingSchema,
  CreateShapeSchema,
  CreateArrowSchema,
  CreateTextSchema,
  HighlightElementSchema,
  MoveShapeSchema,
  HighlightShapeSchema,
  AlignShapesSchema,
  DistributeShapesSchema,
  SmartPlaceSchema,
  CreateAnalysisPathSchema,
]);

/**
 * Schema for complete agent response
 */
export const AgentResponseSchema = z.object({
  actions: z.array(AgentActionSchema).max(5, "Maximum 5 actions per query"),
  reasoning: z.string()
});

// Valid position values per action type
const CHART_POSITIONS   = new Set(['center', 'right_of_chart', 'below_chart', 'auto']);
const DEFAULT_POSITIONS = new Set(['center', 'right_of_chart', 'below_chart']);

/**
 * Coerce a position value to the nearest valid option.
 * Returns 'center' when the value is unrecognised.
 */
function normalisePosition(pos, allowAuto = false) {
  if (!pos) return 'center';
  const allowed = allowAuto ? CHART_POSITIONS : DEFAULT_POSITIONS;
  if (allowed.has(pos)) return pos;
  // Best-effort mapping for common LLM hallucinations
  if (pos === 'left' || pos === 'top' || pos === 'inline') return 'center';
  if (pos === 'right') return 'right_of_chart';
  if (pos === 'below' || pos === 'bottom') return 'below_chart';
  return 'center';
}

/**
 * Pre-process an actions array to fix known LLM hallucinations before strict
 * Zod validation.  Mutates a deep clone — never touches the original.
 */
function sanitiseActions(response) {
  if (!response?.actions) return response;
  const cloned = JSON.parse(JSON.stringify(response));
  cloned.actions = cloned.actions.map(action => {
    if (!action || typeof action !== 'object') return action;
    // Normalise position on actions that carry one
    if ('position' in action) {
      const allowAuto = action.type === 'create_chart';
      action.position = normalisePosition(action.position, allowAuto);
    }
    // Ensure reasoning is always a string
    if (action.reasoning === undefined || action.reasoning === null) {
      action.reasoning = '';
    }
    return action;
  });
  return cloned;
}

/**
 * Validate agent response structure
 * @param {Object} response - Agent response to validate
 * @returns {Object} Validated response
 * @throws {ZodError} If validation fails
 */
export function validateActions(response) {
  return AgentResponseSchema.parse(sanitiseActions(response));
}

/**
 * Safe validation that returns success/error object
 * @param {Object} response - Agent response to validate
 * @returns {Object} { success: boolean, data?: Object, error?: string }
 */
export function validateActionsSafe(response) {
  try {
    const validated = AgentResponseSchema.parse(sanitiseActions(response));
    return {
      success: true,
      data: validated
    };
  } catch (error) {
    return {
      success: false,
      error: error.message
    };
  }
}

