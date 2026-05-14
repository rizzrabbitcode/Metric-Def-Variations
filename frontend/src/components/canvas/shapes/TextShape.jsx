import React, { useState, useCallback } from 'react';
import { BaseBoxShapeUtil, HTMLContainer, Rectangle2d, T, useEditor, useValue } from '@tldraw/tldraw';
import { ChartInsightsMarkdown, InsightsStickyChrome } from '../../ChartInsightsMarkdown';

function InsightTextBoxInner({ shape, editor, isDrawingTool, w, h }) {
  const { text, fontSize, chartTitle } = shape.props;
  const [editing, setEditing] = useState(false);

  const updateText = useCallback(
    (next) => {
      editor.updateShape({
        ...shape,
        props: {
          ...shape.props,
          text: next
        }
      });
    },
    [editor, shape]
  );

  const headerActions = (
    <>
      <button
        type="button"
        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
          !editing ? 'bg-yellow-300/80 text-yellow-950' : 'text-yellow-800 hover:bg-yellow-200/80'
        }`}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          setEditing(false);
        }}
      >
        Preview
      </button>
      <button
        type="button"
        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
          editing ? 'bg-yellow-300/80 text-yellow-950' : 'text-yellow-800 hover:bg-yellow-200/80'
        }`}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          setEditing(true);
        }}
      >
        Edit
      </button>
    </>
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
        <InsightsStickyChrome chartTitle={chartTitle || ''} headerActions={headerActions}>
          {editing ? (
            <textarea
              value={text}
              onChange={(e) => {
                e.stopPropagation();
                updateText(e.target.value);
              }}
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              className="min-h-[120px] w-full flex-1 resize-none rounded border border-yellow-300/80 bg-yellow-50/90 p-2 font-mono text-[11px] leading-relaxed text-yellow-950 outline-none"
              style={{ fontSize: `${fontSize}px` }}
              spellCheck={false}
              placeholder="Markdown or plain text…"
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
 * Used for annotations and notes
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
        return <InsightTextBoxInner shape={shape} editor={editor} isDrawingTool={isDrawingTool} w={w} h={h} />;
      }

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
              boxShadow: '0 2px 4px rgba(0,0,0,0.1)',
              overflow: 'hidden'
            }}
          >
            <textarea
              value={text}
              onChange={(e) => {
                e.stopPropagation();
                editor.updateShape({
                  ...shape,
                  props: {
                    ...shape.props,
                    text: e.target.value
                  }
                });
              }}
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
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

  canEdit() {
    return true;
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
