import React, { useEffect, useRef } from 'react';
import {
  createFormulaEditor,
  createFormulaExtensions,
  insertTextAtCursor,
  setEditorErrors,
} from './formula/formulaHighlight';

export default function FormulaEditor({
  value,
  onChange,
  columnNames = [],
  errors = [],
  onFocus,
  onRegister,
}) {
  const containerRef = useRef(null);
  const viewRef = useRef(null);
  const onChangeRef = useRef(onChange);
  const onFocusRef = useRef(onFocus);

  onChangeRef.current = onChange;
  onFocusRef.current = onFocus;

  useEffect(() => {
    if (!containerRef.current) return;

    const extensions = createFormulaExtensions(
      columnNames,
      (text) => onChangeRef.current?.(text),
      () => onFocusRef.current?.()
    );

    const view = createFormulaEditor(containerRef.current, value, extensions);
    viewRef.current = view;

    const api = {
      insertText: (text) => insertTextAtCursor(view, text),
      focus: () => view.focus(),
    };
    onRegister?.(api);

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== (value || '')) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value || '' },
      });
    }
  }, [value]);

  useEffect(() => {
    setEditorErrors(viewRef.current, errors);
  }, [errors]);

  const handleDragOver = (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDrop = (e) => {
    e.preventDefault();
    const field = e.dataTransfer.getData('text/plain');
    if (field && viewRef.current) {
      insertTextAtCursor(viewRef.current, `SUM(${field})`);
    }
  };

  return (
    <div
      ref={containerRef}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      className="rounded-md border border-gray-200 bg-gray-50 overflow-hidden"
      style={{ minHeight: 48 }}
    />
  );
}
