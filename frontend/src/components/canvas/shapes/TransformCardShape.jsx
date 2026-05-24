import React, { useState, useCallback, useEffect, useRef } from 'react';
import { BaseBoxShapeUtil, HTMLContainer, Rectangle2d, T, useValue } from '@tldraw/tldraw';
import { Wand2, ArrowUp, ArrowRightToLine, X, Loader2 } from 'lucide-react';

// Backend API endpoint
const API = process.env.REACT_APP_API_URL || 'http://localhost:8000';

/**
 * Custom TLDraw Shape for Transform Card
 * Allows users to transform charts using natural language on the canvas
 * 
 * Features:
 * - Input field for transformation prompt
 * - Contextual examples based on chart type
 * - Loading state during transformation
 * - Error handling
 * - Auto-deletes after successful transformation
 */
export class TransformCardShape extends BaseBoxShapeUtil {
  static type = 'transform-card';
  
  static props = {
    w: T.number,
    h: T.number,
    chartId: T.string,            // Parent chart ID
    chartTitle: T.string,          // Parent chart title
    dimensions: T.arrayOf(T.string), // Parent chart dimensions
    measures: T.arrayOf(T.string),   // Parent chart measures
    isDerived: T.boolean,          // Is parent a derived chart
    chartType: T.string,           // Parent chart type for contextual examples
    examples: T.arrayOf(T.string), // Contextual examples
    prompt: T.string,              // User's transformation prompt
    isLoading: T.boolean,          // Transformation in progress
    error: T.string,               // Error message if failed
    datasetId: T.string,           // Dataset ID for API call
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
      isDerived: false,
      chartType: '',
      examples: [],
      prompt: '',
      isLoading: false,
      error: '',
      datasetId: '',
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
    
    const TransformCardContent = () => {
      const [localPrompt, setLocalPrompt] = useState(shape.props.prompt || '');
      const [isLoading, setIsLoading] = useState(shape.props.isLoading || false);
      const inputRef = useRef(null);
      
      const {
        w,
        h,
        chartId,
        chartTitle,
        dimensions,
        measures,
        isDerived,
        examples,
        error,
        datasetId,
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

      // Handle transformation
      const handleTransform = useCallback(async () => {
        if (!localPrompt.trim() || !chartId) return;
        
        // Get API key and model settings from localStorage if not in props
        const currentApiKey = apiKey || localStorage.getItem('gemini_api_key');
        const currentModel = model || localStorage.getItem('gemini_model') || 'gemini-2.5-flash';
        const currentGemmaModel = localStorage.getItem('gemma_model') || '';
        
        if (!currentApiKey) {
          editor.updateShape({
            id: shape.id,
            type: 'transform-card',
            props: {
              ...shape.props,
              error: 'Please configure your Gemini API key in Settings first.',
              isLoading: false
            }
          });
          return;
        }
        
        setIsLoading(true);
        editor.updateShape({
          id: shape.id,
          type: 'transform-card',
          props: {
            ...shape.props,
            isLoading: true,
            error: '',
            prompt: localPrompt
          }
        });
        
        try {
          const response = await fetch(`${API}/chart-transform`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chart_id: chartId,
              user_prompt: localPrompt,
              api_key: currentApiKey,
              model: currentModel,
              gemma_model: currentGemmaModel
            })
          });
          
          if (!response.ok) {
            const errorText = await response.text();
            throw new Error(errorText);
          }
          
          const result = await response.json();
          
          // Trigger custom event for App.jsx to handle chart creation
          const event = new CustomEvent('transform-complete', {
            detail: {
              result,
              cardId: shape.id
            }
          });
          window.dispatchEvent(event);
          
          // Delete this card after a brief success message
          setTimeout(() => {
            try {
              editor.deleteShape(shape.id);
            } catch (e) {
              console.log('Card already deleted');
            }
          }, 500);
          
        } catch (error) {
          console.error('Transformation failed:', error);
          setIsLoading(false);
          editor.updateShape({
            id: shape.id,
            type: 'transform-card',
            props: {
              ...shape.props,
              error: error.message || 'Transformation failed',
              isLoading: false
            }
          });
        }
      }, [localPrompt, chartId, datasetId, apiKey, model, editor, shape.id, shape.props]);

      // Handle Cancel
      const handleCancel = useCallback(() => {
        editor.deleteShape(shape.id);
      }, [editor, shape.id]);

      // Handle Enter key
      const handleKeyDown = useCallback((e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          handleTransform();
        } else if (e.key === 'Escape') {
          handleCancel();
        }
      }, [handleTransform, handleCancel]);

      // Handle example click
      const handleExampleClick = useCallback((example) => {
        setLocalPrompt(example);
        if (inputRef.current) {
          inputRef.current.focus();
        }
      }, []);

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
                <Wand2 size={14} style={{ color: '#a78bfa' }} />
                <span style={{ fontSize: '12px', fontWeight: 600, color: '#ffffff', letterSpacing: '0.01em' }}>
                  Transform Chart Data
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
                  value={localPrompt}
                  onChange={(e) => setLocalPrompt(e.target.value)}
                  onKeyDown={handleKeyDown}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  placeholder="Describe transformation (e.g., keep top 10, filter where value > 1000...)"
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
                  onClick={(e) => { e.stopPropagation(); handleTransform(); }}
                  onPointerDown={(e) => e.stopPropagation()}
                  disabled={isLoading || !localPrompt.trim()}
                  title="Transform (Cmd+Enter)"
                  style={{
                    position: 'absolute',
                    bottom: '8px',
                    right: '8px',
                    width: '26px',
                    height: '26px',
                    borderRadius: '50%',
                    backgroundColor: isLoading || !localPrompt.trim() ? '#e5e7eb' : '#6366f1',
                    border: 'none',
                    cursor: isLoading || !localPrompt.trim() ? 'default' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    pointerEvents: 'all',
                    transition: 'background-color 0.15s'
                  }}
                  onMouseEnter={(e) => {
                    if (!isLoading && localPrompt.trim()) e.currentTarget.style.backgroundColor = '#4f46e5';
                  }}
                  onMouseLeave={(e) => {
                    if (!isLoading && localPrompt.trim()) e.currentTarget.style.backgroundColor = '#6366f1';
                  }}
                >
                  {isLoading
                    ? <Loader2 size={13} style={{ color: '#9ca3af', animation: 'spin 1s linear infinite' }} />
                    : <ArrowUp size={13} style={{ color: localPrompt.trim() ? '#ffffff' : '#9ca3af' }} />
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
                  Transforming chart...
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

    return <TransformCardContent />;
  }

  indicator(shape) {
    return <rect width={shape.props.w} height={shape.props.h} />;
  }
}

