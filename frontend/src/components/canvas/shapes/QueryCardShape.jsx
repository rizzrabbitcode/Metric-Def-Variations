import React, { useState, useCallback, useEffect, useRef } from 'react';
import { BaseBoxShapeUtil, HTMLContainer, Rectangle2d, T, useValue } from '@tldraw/tldraw';
import { MessageSquare, ArrowUp, ArrowRightToLine, X, Loader2 } from 'lucide-react';

// Backend API endpoint
const API = process.env.REACT_APP_API_URL || 'http://localhost:8000';

/**
 * Custom TLDraw Shape for Query Card
 * Allows users to ask AI questions about charts using natural language on the canvas
 * 
 * Features:
 * - Input field for question
 * - Contextual examples based on chart type
 * - Loading state during AI query
 * - Error handling
 * - Creates yellow sticky note with result
 * - Auto-deletes after successful query
 */
export class QueryCardShape extends BaseBoxShapeUtil {
  static type = 'query-card';
  
  static props = {
    w: T.number,
    h: T.number,
    chartId: T.string,            // Chart being queried
    chartTitle: T.string,          // Chart title
    dimensions: T.arrayOf(T.string), // Chart dimensions
    measures: T.arrayOf(T.string),   // Chart measures
    chartType: T.string,           // Chart type for contextual examples
    examples: T.arrayOf(T.string), // Contextual question examples
    query: T.string,               // User's question
    isLoading: T.boolean,          // Query in progress
    error: T.string,               // Error message if failed
    apiKey: T.string,              // Gemini API key
    model: T.string                // Gemini model
  };

  getDefaultProps() {
    return {
      w: 320,
      h: 270,
      chartId: '',
      chartTitle: '',
      dimensions: [],
      measures: [],
      chartType: '',
      examples: [],
      query: '',
      isLoading: false,
      error: '',
      apiKey: '',
      model: 'gemini-2.5-flash'
    };
  }

  getGeometry(shape) {
    return new Rectangle2d({
      width: shape.props.w,
      height: shape.props.h,
      isFilled: true
    });
  }

  canBind() {
    return false;
  }

  isAspectRatioLocked() {
    return false;
  }

  component(shape) {
    const editor = this.editor;
    
    const QueryCardContent = () => {
      const [localQuery, setLocalQuery] = useState(shape.props.query || '');
      const [isLoading, setIsLoading] = useState(shape.props.isLoading || false);
      const inputRef = useRef(null);
      
      const {
        w,
        h,
        chartId,
        chartTitle,
        examples,
        error,
        apiKey,
        model
      } = shape.props;

      // Transparent to pointer events when a drawing/annotation tool is active
      const isDrawingTool = useValue('isDrawingTool', () => {
        const toolId = editor.getCurrentTool().id;
        return toolId !== 'select' && toolId !== 'zoom';
      }, [editor]);
      
      // Focus input on mount
      useEffect(() => {
        if (inputRef.current) {
          inputRef.current.focus();
        }
      }, []);
      
      const handleQuery = useCallback(async () => {
        if (!localQuery.trim() || isLoading) return;

        const currentApiKey = apiKey || localStorage.getItem('gemini_api_key');
        const currentModel = model || localStorage.getItem('gemini_model') || 'gemini-2.5-flash';

        if (!currentApiKey) {
          editor.updateShape({
            id: shape.id,
            type: 'query-card',
            props: { ...shape.props, error: 'API key required', isLoading: false },
          });
          return;
        }

        editor.updateShape({
          id: shape.id,
          type: 'query-card',
          props: { ...shape.props, isLoading: true, error: '' },
        });

        setIsLoading(true);

        try {
          console.log('🔍 Sending AI query:', localQuery);
          
          const response = await fetch(`${API}/ai-explore`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chart_id: chartId,
              user_query: localQuery,
              api_key: currentApiKey,
              model: currentModel,
            }),
          });

          const result = await response.json();

          if (!result.success) {
            throw new Error(result.answer || 'Query failed');
          }

          console.log('✅ AI query successful');

          // Dispatch custom event for App.jsx to handle sticky note creation
          window.dispatchEvent(new CustomEvent('query-complete', {
            detail: { result, cardId: shape.id, chartId }
          }));

          // Card will be deleted by the event handler after sticky note is created

        } catch (err) {
          console.error('❌ Query error:', err);
          editor.updateShape({
            id: shape.id,
            type: 'query-card',
            props: { ...shape.props, error: err.message, isLoading: false },
          });
          setIsLoading(false);
        }
      }, [localQuery, isLoading, chartId, apiKey, model, editor, shape]);

      const handleCancel = useCallback(() => {
        editor.deleteShape(shape.id);
      }, [editor, shape.id]);

      const handleExampleClick = useCallback((example) => {
        setLocalQuery(example);
        if (inputRef.current) {
          inputRef.current.focus();
        }
      }, []);

      // Keyboard shortcuts
      const handleKeyDown = useCallback((e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
          e.preventDefault();
          handleQuery();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          handleCancel();
        }
      }, [handleQuery, handleCancel]);

      return (
        <HTMLContainer
          id={shape.id}
          style={{
            width: w,
            height: h,
            pointerEvents: isDrawingTool ? 'none' : 'all',
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'center',
            overflow: 'hidden'
          }}
        >
          <div
            style={{
              width: '100%',
              height: '100%',
              borderRadius: '10px',
              boxShadow: '0 8px 32px rgba(0,0,0,0.25), 0 0 0 1px rgba(255,255,255,0.08)',
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
              fontFamily: 'system-ui, -apple-system, sans-serif',
              pointerEvents: 'all'
            }}
          >
            {/* ── Dark draggable header bar ── */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '8px 10px',
                backgroundColor: '#1a1a1a',
                cursor: 'grab',
                userSelect: 'none',
                borderBottom: '1px solid #2a2a2a',
                flexShrink: 0
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                <MessageSquare size={14} style={{ color: '#a78bfa' }} />
                <span style={{ fontSize: '12px', fontWeight: 600, color: '#ffffff', letterSpacing: '0.01em' }}>
                  Ask Question
                </span>
              </div>
              <button
                onClick={(e) => { e.stopPropagation(); handleCancel(); }}
                onPointerDown={(e) => e.stopPropagation()}
                disabled={isLoading}
                style={{
                  background: 'transparent',
                  border: 'none',
                  cursor: isLoading ? 'not-allowed' : 'pointer',
                  padding: '2px',
                  borderRadius: '4px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: isLoading ? 0.4 : 0.7,
                  color: '#ffffff',
                  pointerEvents: 'all'
                }}
                onMouseEnter={(e) => { if (!isLoading) e.currentTarget.style.opacity = '1'; }}
                onMouseLeave={(e) => { e.currentTarget.style.opacity = isLoading ? '0.4' : '0.7'; }}
              >
                <X size={14} />
              </button>
            </div>

            {/* ── Body ── */}
            <div
              onPointerDown={(e) => e.stopPropagation()}
              style={{
                flex: 1,
                backgroundColor: '#ffffff',
                borderRadius: '0 0 10px 10px',
                padding: '10px 12px 12px',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
                overflow: 'hidden'
              }}
            >
              {/* Textarea with embedded send button */}
              <div style={{ position: 'relative', flexShrink: 0 }}>
                <textarea
                  ref={inputRef}
                  value={localQuery}
                  onChange={(e) => setLocalQuery(e.target.value)}
                  onKeyDown={handleKeyDown}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  placeholder="Ask a question about this chart..."
                  disabled={isLoading}
                  rows={2}
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    paddingBottom: '32px',
                    border: '1px solid #e5e7eb',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontFamily: 'inherit',
                    resize: 'none',
                    outline: 'none',
                    backgroundColor: isLoading ? '#f9fafb' : '#ffffff',
                    color: '#1f2937',
                    lineHeight: 1.5,
                    boxSizing: 'border-box',
                    pointerEvents: 'all'
                  }}
                  onFocus={(e) => (e.currentTarget.style.borderColor = '#6366f1')}
                  onBlur={(e) => (e.currentTarget.style.borderColor = '#e5e7eb')}
                />
                {/* Circular send button */}
                <button
                  onClick={(e) => { e.stopPropagation(); handleQuery(); }}
                  onPointerDown={(e) => e.stopPropagation()}
                  disabled={isLoading || !localQuery.trim()}
                  title="Ask (Cmd+Enter)"
                  style={{
                    position: 'absolute',
                    bottom: '8px',
                    right: '8px',
                    width: '26px',
                    height: '26px',
                    borderRadius: '50%',
                    backgroundColor: isLoading || !localQuery.trim() ? '#e5e7eb' : '#6366f1',
                    border: 'none',
                    cursor: isLoading || !localQuery.trim() ? 'default' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    pointerEvents: 'all',
                    transition: 'background-color 0.15s'
                  }}
                  onMouseEnter={(e) => {
                    if (!isLoading && localQuery.trim()) e.currentTarget.style.backgroundColor = '#4f46e5';
                  }}
                  onMouseLeave={(e) => {
                    if (!isLoading && localQuery.trim()) e.currentTarget.style.backgroundColor = '#6366f1';
                  }}
                >
                  {isLoading
                    ? <Loader2 size={13} style={{ color: '#9ca3af', animation: 'spin 1s linear infinite' }} />
                    : <ArrowUp size={13} style={{ color: localQuery.trim() ? '#ffffff' : '#9ca3af' }} />
                  }
                </button>
              </div>

              {/* Error */}
              {error && (
                <div style={{
                  padding: '8px 10px',
                  backgroundColor: '#fee2e2',
                  border: '1px solid #fecaca',
                  borderRadius: '6px',
                  color: '#dc2626',
                  fontSize: '12px',
                  flexShrink: 0
                }}>
                  {error}
                </div>
              )}

              {/* Loading state */}
              {isLoading && (
                <div style={{
                  padding: '8px 10px',
                  backgroundColor: '#eff6ff',
                  border: '1px solid #bfdbfe',
                  borderRadius: '6px',
                  color: '#1d4ed8',
                  fontSize: '12px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  flexShrink: 0
                }}>
                  <div style={{
                    width: '12px', height: '12px',
                    border: '2px solid #3b82f6',
                    borderTopColor: 'transparent',
                    borderRadius: '50%',
                    animation: 'spin 0.8s linear infinite',
                    flexShrink: 0
                  }} />
                  Asking AI...
                </div>
              )}

              {/* Plain suggestion list */}
              {examples.length > 0 && !isLoading && (
                <div style={{ overflow: 'hidden', flex: 1 }}>
                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                    {examples.map((example, idx) => (
                      <div
                        key={idx}
                        onClick={(e) => { e.stopPropagation(); handleExampleClick(example); }}
                        onPointerDown={(e) => e.stopPropagation()}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '5px 2px',
                          borderBottom: idx < examples.length - 1 ? '1px solid #f3f4f6' : 'none',
                          cursor: 'pointer',
                          fontSize: '12px',
                          fontWeight: 500,
                          color: '#374151',
                          gap: '8px',
                          pointerEvents: 'all'
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.color = '#6366f1';
                          const icon = e.currentTarget.querySelector('.arrow-icon');
                          if (icon) icon.style.color = '#6366f1';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.color = '#374151';
                          const icon = e.currentTarget.querySelector('.arrow-icon');
                          if (icon) icon.style.color = '#d1d5db';
                        }}
                      >
                        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {example}
                        </span>
                        <ArrowRightToLine
                          size={13}
                          className="arrow-icon"
                          style={{ flexShrink: 0, color: '#d1d5db' }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          <style>{`
            @keyframes spin { to { transform: rotate(360deg); } }
          `}</style>
        </HTMLContainer>
      );
    };
    
    return <QueryCardContent />;
  }

  indicator(shape) {
    return <rect width={shape.props.w} height={shape.props.h} />;
  }

  canEdit() {
    return false;
  }

  canResize() {
    return true;
  }

  canRotate() {
    return false;
  }

  onResize(shape, info) {
    return {
      props: {
        ...shape.props,
        w: Math.max(info.initialBounds.width * info.scaleX, 250),
        h: Math.max(info.initialBounds.height * info.scaleY, 200)
      }
    };
  }
}

