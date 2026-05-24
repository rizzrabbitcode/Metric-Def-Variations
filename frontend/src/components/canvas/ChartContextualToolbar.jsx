import React from 'react';
import {
  track,
  useEditor
} from '@tldraw/tldraw';
import { Sparkle, Table, ChartColumn, Wand2, MessageSquare, FlaskConical } from 'lucide-react';

/**
 * Toolbar Actions Configuration
 * Scalable structure for adding/removing toolbar actions
 */
const TOOLBAR_ACTIONS = [
  {
    id: 'transform',
    label: 'Transform',
    icon: Wand2,
    tooltip: 'Transform chart data'
  },
  {
    id: 'query',
    label: 'Ask Question',
    icon: MessageSquare,
    tooltip: 'Ask AI about this chart'
  },
  {
    id: 'chart-insights',
    label: 'Insights',
    icon: Sparkle,
    tooltip: 'Generate quick chart insights'
  },
  {
    id: 'show-table',
    label: 'Data Table',
    icon: Table,
    tooltip: 'Show data table'
  },
  {
    id: 'chart-actions',
    label: 'Chart Actions',
    icon: ChartColumn,
    tooltip: 'Open chart actions panel'
  }
];

/**
 * ChartContextualToolbar Component
 * 
 * Displays a contextual toolbar above selected chart shapes with quick-access actions.
 * Uses TLDraw's built-in contextual toolbar primitives for consistent UI/UX.
 * 
 * @param {Function} onTransformShortcut - Callback when Transform button is clicked
 * @param {Function} onQueryShortcut - Callback when Query button is clicked (canvas card)
 * @param {Function} onChartInsightShortcut - Callback when Chart Insights button is clicked
 * @param {Function} onShowTableShortcut - Callback when Show Data Table button is clicked
 * @param {Function} onChartActionsShortcut - Callback when Chart Actions panel button is clicked
 * @param {boolean} apiKeyConfigured - Whether API key is configured (for disabling AI features)
 */
const ChartContextualToolbar = track(({ 
  onTransformShortcut,
  onQueryShortcut,
  onChartInsightShortcut, 
  onShowTableShortcut,
  onChartActionsShortcut,
  apiKeyConfigured = true
}) => {
  const editor = useEditor();
  const [insightsLoading, setInsightsLoading] = React.useState(false);
  const [formulaOpen, setFormulaOpen] = React.useState(false);

  // Only show toolbar when in select.idle state
  const showToolbar = editor.isIn('select.idle');
  
  // Get selected shapes
  const selectedShapes = editor.getSelectedShapes();
  
  // Only show toolbar when exactly one chart is selected
  const selectedCharts = selectedShapes.filter(shape => shape.type === 'chart');
  if (selectedCharts.length !== 1 || !showToolbar) {
    return null;
  }
  
  const selectedChart = selectedCharts[0];

  // Check if this chart carries semantic metric metadata
  const semanticMetric = selectedChart.meta?.semantic_metric || null;
  
  /**
   * Get selection bounds for positioning the toolbar
   * Position on the right side of the chart with 12px spacing
   * Uses fixed positioning to ensure toolbar stays at constant size regardless of zoom
   */
  const getToolbarPosition = () => {
    const bounds = editor.getSelectionRotatedScreenBounds();
    if (!bounds) return null;
    
    // Use screen coordinates for fixed positioning
    // This ensures the toolbar doesn't scale with canvas zoom
    return {
      left: `${bounds.x + bounds.width + 12}px`,
      top: `${bounds.y}px`
    };
  };
  
  /**
   * Handle action button clicks
   * Maps action IDs to their respective callbacks
   */
  const handleActionClick = async (actionId) => {
    // TLDraw shape IDs have format "shape:uuid"
    // But node state stores only the UUID part, so we need to strip the prefix
    const tldrawShapeId = selectedChart.id;
    const nodeId = tldrawShapeId.replace('shape:', '');
    
    console.log('🎯 Toolbar action clicked:', actionId);
    console.log('🎯 TLDraw shape ID:', tldrawShapeId);
    console.log('🎯 Node ID (stripped):', nodeId);
    
    try {
      switch (actionId) {
        case 'transform':
          console.log('✨ Calling onTransformShortcut with node ID:', nodeId);
          if (onTransformShortcut) {
            onTransformShortcut(nodeId);
          } else {
            console.error('❌ onTransformShortcut is not defined');
          }
          break;
        case 'query':
          console.log('💬 Calling onQueryShortcut with node ID:', nodeId);
          if (onQueryShortcut) {
            onQueryShortcut(nodeId);
          } else {
            console.error('❌ onQueryShortcut is not defined');
          }
          break;
        case 'chart-insights':
          console.log('💡 Calling onChartInsightShortcut with node ID:', nodeId);
          // Show loading state for insights generation
          setInsightsLoading(true);
          try {
            if (onChartInsightShortcut) {
              await onChartInsightShortcut(nodeId);
            } else {
              console.error('❌ onChartInsightShortcut is not defined');
            }
          } finally {
            setInsightsLoading(false);
          }
          break;
        case 'show-table':
          console.log('📊 Calling onShowTableShortcut with node ID:', nodeId);
          if (onShowTableShortcut) {
            onShowTableShortcut(nodeId);
          } else {
            console.error('❌ onShowTableShortcut is not defined');
          }
          break;
        case 'chart-actions':
          console.log('🎛️ Calling onChartActionsShortcut with node ID:', nodeId);
          if (onChartActionsShortcut) {
            onChartActionsShortcut(nodeId);
          } else {
            console.error('❌ onChartActionsShortcut is not defined');
          }
          break;
        default:
          console.warn(`Unknown action: ${actionId}`);
      }
    } catch (error) {
      console.error('Error handling toolbar action:', error);
      setInsightsLoading(false);
    }
  };
  
  /**
   * Check if an action should be disabled
   */
  const isActionDisabled = (actionId) => {
    // Disable AI-related actions if API key is not configured
    if ((actionId === 'chart-insights' || actionId === 'transform' || actionId === 'query') && !apiKeyConfigured) {
      return true;
    }
    // Disable insights button while loading
    if (actionId === 'chart-insights' && insightsLoading) {
      return true;
    }
    return false;
  };
  
  /**
   * Get the appropriate icon for an action based on its state
   */
  const getActionIcon = (action) => {
    // For insights loading, we can add a spinning animation via CSS class
    return action.icon;
  };
  
  const position = getToolbarPosition();
  
  if (!position) return null;
  
  return (
    <div
      style={{
        position: 'fixed',
        left: position.left,
        top: position.top,
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
        padding: '6px',
        backgroundColor: '#1a1a1a',
        border: '1px solid #2a2a2a',
        borderRadius: '10px',
        boxShadow: '0 4px 12px rgba(0, 0, 0, 0.4), 0 0 0 1px rgba(255, 255, 255, 0.1)',
        zIndex: 1000,
        pointerEvents: 'all',
        transform: 'none',
        minWidth: '148px',
        maxWidth: '200px'
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Semantic metric badge */}
      {semanticMetric && (
        <div style={{ marginBottom: 2 }}>
          <button
            title="View semantic metric formula"
            onClick={e => { e.stopPropagation(); setFormulaOpen(o => !o); }}
            style={{
              display: 'flex', flexDirection: 'row', alignItems: 'center',
              gap: 8, padding: '6px 8px', width: '100%',
              background: formulaOpen ? '#1e3a5f' : 'transparent',
              border: 'none', borderRadius: 7, cursor: 'pointer',
              color: '#60A5FA',
            }}
          >
            <FlaskConical size={14} />
            <span style={{ fontSize: 12, fontWeight: 600 }}>
              {semanticMetric.label || semanticMetric.name}
            </span>
          </button>
          {formulaOpen && (
            <div style={{
              padding: '6px 8px 4px', borderTop: '1px solid #2a2a2a',
            }}>
              <code style={{
                fontSize: 10, color: '#93C5FD', fontFamily: 'monospace',
                wordBreak: 'break-all', display: 'block', marginBottom: 3,
              }}>
                {semanticMetric.expression}
              </code>
              {semanticMetric.description && (
                <p style={{ fontSize: 10, color: '#9CA3AF', margin: 0 }}>
                  {semanticMetric.description}
                </p>
              )}
            </div>
          )}
          <div style={{ height: 1, background: '#2a2a2a', margin: '2px 0' }} />
        </div>
      )}
      {TOOLBAR_ACTIONS.map((action) => {
        const disabled = isActionDisabled(action.id);
        const IconComponent = getActionIcon(action);
        const isLoading = action.id === 'chart-insights' && insightsLoading;
        
        return (
          <button
            key={action.id}
            title={disabled && !apiKeyConfigured ? 'Configure API key in Settings first' : action.tooltip}
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              if (!disabled) {
                handleActionClick(action.id);
              }
            }}
            disabled={disabled}
            style={{
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'flex-start',
              gap: '8px',
              padding: '6px 8px',
              textAlign: 'left',
              cursor: disabled ? 'not-allowed' : 'pointer',
              opacity: disabled ? 0.3 : 1,
              backgroundColor: 'transparent',
              border: 'none',
              borderRadius: '7px',
              width: '100%',
              minHeight: '34px',
              flexShrink: 0,
              transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
              color: disabled ? '#6b6b6b' : '#ffffff',
              position: 'relative'
            }}
            onMouseEnter={(e) => {
              if (!disabled) {
                e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.15)';
                e.currentTarget.style.transform = 'scale(1.08)';
              }
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = 'transparent';
              e.currentTarget.style.transform = 'scale(1)';
            }}
          >
            <span
              className={isLoading ? 'loading-spin' : ''}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: '20px',
                height: '20px',
                flexShrink: 0
              }}
            >
              <IconComponent size={18} strokeWidth={2} />
            </span>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 500,
                lineHeight: 1.2,
                whiteSpace: 'normal',
                textAlign: 'left'
              }}
            >
              {action.label}
            </span>
          </button>
        );
      })}
    </div>
  );
});

export default ChartContextualToolbar;

