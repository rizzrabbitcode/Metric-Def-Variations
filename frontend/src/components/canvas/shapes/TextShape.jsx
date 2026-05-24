import React, { useState, useCallback, useEffect, useRef } from 'react';
import { BaseBoxShapeUtil, HTMLContainer, Rectangle2d, T, useEditor, useValue } from '@tldraw/tldraw';
import { Pencil, Check } from 'lucide-react';
import { ChartInsightsMarkdown, InsightsStickyChrome } from '../../ChartInsightsMarkdown';

function InsightTextBoxInner({ shape, editor, isDrawingTool, w, h }) {
  const { text, fontSize, chartTitle } = shape.props;
  const [editing, setEditing] = useState(false);
  // Draft state: edits stay local until checkmark is clicked — prevents position jump
  const [draft, setDraft] = useState(text);

  // Keep draft in sync if shape text changes externally (e.g. undo)
  useEffect(() => {
    if (!editing) {
      setDraft(text);
    }
  }, [text, editing]);

  // Scroll isolation — stop wheel events from bubbling to TLDraw canvas
  const scrollRef = useRef(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const handleWheel = (e) => {
      e.stopPropagation();
      const { scrollTop, scrollHeight, clientHeight } = el;
      const isAtTop = scrollTop === 0 && e.deltaY < 0;
      const isAtBottom = scrollTop + clientHeight >= scrollHeight && e.deltaY > 0;
      if (isAtTop || isAtBottom) e.preventDefault();
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, []);

  // Save draft to TLDraw store — use {id, type, props} to avoid spreading stale x/y
  const handleSave = useCallback(() => {
    editor.updateShape({
      id: shape.id,
      type: 'textbox',
      props: { ...shape.props, text: draft }
    });
    setEditing(false);
  }, [editor, shape.id, shape.props, draft]);

  const handleStartEdit = useCallback(() => {
    setDraft(shape.props.text); // sync draft to current text when entering edit
    setEditing(true);
  }, [shape.props.text]);

  // Header action: pencil (preview mode) or checkmark (edit mode)
  const headerActions = editing ? (
    <button
      type="button"
      title="Save"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); handleSave(); }}
      style={{
        background: 'transparent',
        border: 'none',
        cursor: 'pointer',
        padding: '3px',
        borderRadius: '4px',
        display: 'flex',
        alignItems: 'center',
        color: '#15803d',
        opacity: 0.85,
        pointerEvents: 'all'
      }}
      onMouseEnter={(e) => { e.currentTarget.style.opacity = '1'; }}
      onMouseLeave={(e) => { e.currentTarget.style.opacity = '0.85'; }}
    >
      <Check size={14} />
    </button>
  ) : (
    <button
      type="button"
      title="Edit"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); handleStartEdit(); }}
      style={{
        background: 'transparent',
        border: 'none',
        cursor: 'pointer',
        padding: '3px',
        borderRadius: '4px',
        display: 'flex',
        alignItems: 'center',
        color: '#374151',
        opacity: 0.7,
        pointerEvents: 'all'
      }}
      onMouseEnter={(e) => { e.currentTarget.style.opacity = '1'; }}
      onMouseLeave={(e) => { e.currentTarget.style.opacity = '0.7'; }}
    >
      <Pencil size={13} />
    </button>
  );

  return (
    <HTMLContainer
      style={{
        width: w,
        height: h,
        pointerEvents: isDrawingTool ? 'none' : 'all'
      }}
    >
      <div style={{ boxSizing: 'border-box', width: '100%', height: '100%' }}>
        <InsightsStickyChrome
          chartTitle={chartTitle || ''}
          headerActions={headerActions}
          scrollRef={scrollRef}
        >
          {editing ? (
            <textarea
              autoFocus
              value={draft}
              onChange={(e) => {
                e.stopPropagation();
                setDraft(e.target.value);
              }}
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                e.stopPropagation();
              }}
              style={{
                display: 'block',
                width: '100%',
                minHeight: '100%',
                resize: 'none',
                border: 'none',
                borderRadius: 0,
                backgroundColor: 'transparent',
                padding: 0,
                fontFamily: 'system-ui, -apple-system, sans-serif',
                fontSize: '12px',
                lineHeight: 1.6,
                color: '#374151',
                outline: 'none',
                boxSizing: 'border-box'
              }}
              spellCheck={false}
              placeholder="Edit insights…"
            />
          ) : (
            <div onPointerDown={(e) => e.stopPropagation()}>
              <ChartInsightsMarkdown>{text}</ChartInsightsMarkdown>
            </div>
          )}
        </InsightsStickyChrome>
      </div>
    </HTMLContainer>
  );
}

/**
 * Custom TLDraw Shape for Text Boxes
 * Used for annotations, notes, and AI chart insights.
 */
export class TextBoxShape extends BaseBoxShapeUtil {
  static type = 'textbox';

  static props = {
    w: T.number,
    h: T.number,
    text: T.string,
    fontSize: T.number,
    isAIInsights: T.boolean,
    chartTitle: T.string
  };

  getDefaultProps() {
    return {
      w: 200,
      h: 100,
      text: '',
      fontSize: 14,
      isAIInsights: false,
      chartTitle: ''
    };
  }

  getGeometry(shape) {
    return new Rectangle2d({
      width: shape.props.w,
      height: shape.props.h,
      isFilled: true
    });
  }

  component(shape) {
    const TextBoxShapeContent = () => {
      const editor = useEditor();

      const isDrawingTool = useValue(
        'isDrawingTool',
        () => {
          const toolId = editor.getCurrentTool().id;
          return toolId !== 'select' && toolId !== 'zoom';
        },
        [editor]
      );

      const { w, h, text, fontSize, isAIInsights } = shape.props;

      if (isAIInsights) {
        return (
          <InsightTextBoxInner
            shape={shape}
            editor={editor}
            isDrawingTool={isDrawingTool}
            w={w}
            h={h}
          />
        );
      }

      // Plain non-AI text box
      return (
        <HTMLContainer
          style={{
            width: w,
            height: h,
            pointerEvents: isDrawingTool ? 'none' : 'all'
          }}
        >
          <div
            style={{
              width: '100%',
              height: '100%',
              padding: '12px',
              backgroundColor: '#fef3c7',
              border: '2px solid #fbbf24',
              borderRadius: '6px',
              overflow: 'hidden'
            }}
          >
            <textarea
              value={text}
              onChange={(e) => {
                e.stopPropagation();
                editor.updateShape({
                  id: shape.id,
                  type: 'textbox',
                  props: { ...shape.props, text: e.target.value }
                });
              }}
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
              style={{
                width: '100%',
                height: '100%',
                border: 'none',
                background: 'transparent',
                resize: 'none',
                outline: 'none',
                fontSize: `${fontSize}px`,
                fontFamily: 'system-ui, -apple-system, sans-serif',
                color: '#78350f',
                lineHeight: '1.5'
              }}
              placeholder="Type your note here..."
            />
          </div>
        </HTMLContainer>
      );
    };

    return <TextBoxShapeContent />;
  }

  indicator(shape) {
    return <rect width={shape.props.w} height={shape.props.h} />;
  }

  // Disable TLDraw's built-in edit mode — we manage editing state in React
  canEdit() {
    return false;
  }

  canResize() {
    return true;
  }

  isAspectRatioLocked() {
    return false;
  }

  canRotate() {
    return false;
  }

  onResize(shape, info) {
    return {
      props: {
        ...shape.props,
        w: Math.max(info.initialBounds.width * info.scaleX, 100),
        h: Math.max(info.initialBounds.height * info.scaleY, 60)
      }
    };
  }
}
