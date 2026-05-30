import { EditorState, StateEffect, StateField, Facet } from '@codemirror/state';
import {
  EditorView,
  Decoration,
  ViewPlugin,
  keymap,
  placeholder,
} from '@codemirror/view';
import { autocompletion, completionKeymap } from '@codemirror/autocomplete';
import { defaultKeymap } from '@codemirror/commands';
import { METRIC_FUNCTIONS } from '../metricTypes';

const fieldHighlight = Decoration.mark({ class: 'cm-field-token' });
const funcHighlight = Decoration.mark({ class: 'cm-func-token' });
const errorHighlight = Decoration.mark({ class: 'cm-error-token' });

const errorEffect = StateEffect.define();

const errorField = StateField.define({
  create() {
    return Decoration.none;
  },
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(errorEffect)) {
        return e.value;
      }
    }
    return deco;
  },
});

function buildSyntaxHighlight(doc, columnNames) {
  const decorations = [];
  const colSet = new Set(columnNames.map((c) => c.toLowerCase()));

  const funcPattern = /\b(SUM|AVG|MIN|MAX|COUNT)\b/gi;
  let m;
  while ((m = funcPattern.exec(doc)) !== null) {
    decorations.push(funcHighlight.range(m.index, m.index + m[0].length));
  }

  const aggFieldPattern = /\b(SUM|AVG|MIN|MAX|COUNT)\s*\(\s*(\*|[a-zA-Z_][a-zA-Z0-9_]*)\s*\)/gi;
  while ((m = aggFieldPattern.exec(doc)) !== null) {
    const field = m[2];
    if (field !== '*') {
      const fieldStart = m.index + m[0].indexOf(field);
      decorations.push(fieldHighlight.range(fieldStart, fieldStart + field.length));
    }
  }

  const barePattern = /\b[a-zA-Z_][a-zA-Z0-9_]*\b/g;
  while ((m = barePattern.exec(doc)) !== null) {
    const word = m[0];
    if (METRIC_FUNCTIONS.includes(word.toUpperCase())) continue;
    if (colSet.has(word.toLowerCase())) {
      decorations.push(fieldHighlight.range(m.index, m.index + word.length));
    }
  }

  return Decoration.set(decorations.sort((a, b) => a.from - b.from));
}

export const columnNamesFacet = Facet.define({ combine: (values) => values[0] || [] });

const syntaxHighlightPlugin = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = this.build(view);
    }

    build(view) {
      const doc = view.state.doc.toString();
      const columns = view.state.facet(columnNamesFacet);
      const syntax = buildSyntaxHighlight(doc, columns);
      const errors = view.state.field(errorField);
      if (errors && errors.size > 0) {
        return syntax.update({ add: errors.toArray() });
      }
      return syntax;
    }

    update(update) {
      if (update.docChanged || update.viewportChanged || update.state.field(errorField) !== update.startState.field(errorField)) {
        this.decorations = this.build(update.view);
      }
    }
  },
  {
    decorations: (v) => v.decorations,
  }
);

export function buildErrorDecorations(errors, docLength) {
  const ranges = (errors || []).map((err) => {
    const from = Math.max(0, err.start ?? 0);
    const to = Math.min(docLength, (err.end ?? docLength) || 1);
    return errorHighlight.range(from, Math.max(from + 1, to));
  });
  return Decoration.set(ranges);
}

export function createFormulaExtensions(columnNames, onChange, onFocus) {
  return [
    columnNamesFacet.of(columnNames),
    syntaxHighlightPlugin,
    errorField,
    EditorView.lineWrapping,
    placeholder('e.g. SUM(Revenue) / COUNT(Customer_ID)'),
    EditorView.updateListener.of((update) => {
      if (update.docChanged && onChange) {
        onChange(update.state.doc.toString());
      }
      if (update.focusChanged && update.view.hasFocus && onFocus) {
        onFocus(update.view);
      }
    }),
    autocompletion({
      override: [(context) => formulaCompletions(context, columnNames)],
    }),
    keymap.of([...defaultKeymap, ...completionKeymap]),
    EditorView.theme({
      '&': {
        fontSize: '13px',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      },
      '.cm-content': {
        padding: '8px 10px',
        minHeight: '48px',
      },
      '.cm-field-token': { color: '#2563EB', fontWeight: 500 },
      '.cm-func-token': { color: '#6B7280' },
      '.cm-error-token': {
        textDecoration: 'underline wavy #EF4444',
        textUnderlineOffset: '3px',
      },
      '&.cm-focused': { outline: 'none' },
    }),
  ];
}

function formulaCompletions(context, columnNames) {
  const word = context.matchBefore(/[\w]*$/);
  if (!word || (word.from === word.to && !context.explicit)) return null;

  const options = [];

  METRIC_FUNCTIONS.forEach((fn) => {
    options.push({
      label: fn,
      type: 'function',
      apply: fn === 'COUNT' ? 'COUNT(' : `${fn}(`,
    });
  });

  columnNames.forEach((col) => {
    options.push({
      label: col,
      type: 'variable',
      apply: col,
    });
    options.push({
      label: `SUM(${col})`,
      type: 'function',
      apply: `SUM(${col})`,
    });
  });

  return {
    from: word.from,
    options: options.filter((o) => o.label.toLowerCase().startsWith(word.text.toLowerCase())),
  };
}

export function createFormulaEditor(parent, value, extensions) {
  const state = EditorState.create({
    doc: value || '',
    extensions,
  });
  return new EditorView({ state, parent });
}

export function setEditorErrors(view, errors) {
  if (!view) return;
  const deco = buildErrorDecorations(errors, view.state.doc.length);
  view.dispatch({ effects: errorEffect.of(deco) });
}

export function insertTextAtCursor(view, text) {
  if (!view) return;
  const { from, to } = view.state.selection.main;
  view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: from + text.length },
  });
  view.focus();
}
