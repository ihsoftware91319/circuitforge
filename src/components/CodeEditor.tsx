import { useEffect, useRef } from 'react';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection } from '@codemirror/view';
import { EditorState, Compartment } from '@codemirror/state';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, indentOnInput, syntaxHighlighting, HighlightStyle, foldGutter } from '@codemirror/language';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { lintGutter, setDiagnostics, type Diagnostic as CmDiagnostic } from '@codemirror/lint';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { cpp } from '@codemirror/lang-cpp';
import { tags as t } from '@lezer/highlight';
import { arduinoCompletions } from '../arduinoApi';
import type { Diagnostic } from '../compile';

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.modifier, t.operatorKeyword], color: 'var(--syn-kw)', fontWeight: '600' },
  { tag: [t.typeName, t.standard(t.typeName)], color: 'var(--syn-type)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--syn-fn)' },
  { tag: [t.number, t.bool, t.null], color: 'var(--syn-num)' },
  { tag: [t.string, t.character], color: 'var(--syn-str)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: [t.processingInstruction, t.meta], color: 'var(--syn-meta)' },
  { tag: [t.macroName, t.constant(t.variableName)], color: 'var(--syn-num)' },
]);

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '12.5px', backgroundColor: 'var(--canvas)', color: 'var(--text)' },
  '.cm-content': { fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace', caretColor: 'var(--accent)' },
  '.cm-gutters': { backgroundColor: 'var(--panel2)', color: 'var(--muted)', border: 'none', borderRight: '1px solid var(--border)' },
  '.cm-activeLine': { backgroundColor: 'var(--accent-bg)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--accent-bg)', color: 'var(--text)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'rgba(77,171,247,.28) !important' },
  '.cm-tooltip': { backgroundColor: 'var(--panel)', border: '1px solid var(--border)', color: 'var(--text)' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent)', color: '#fff' },
  '.cm-completionDetail': { color: 'var(--muted)', fontStyle: 'normal', marginLeft: '8px' },
  '.cm-diagnostic-error': { borderLeftColor: 'var(--danger)' },
  '.cm-diagnostic-warning': { borderLeftColor: 'var(--warn)' },
  '.cm-scroller': { overflow: 'auto' },
});

export interface EditorApi { goto(line: number, col?: number): void; selectAll(): void }

interface Props {
  value: string;
  onChange(v: string): void;
  diagnostics: Diagnostic[];
  onSave?(): void;
  apiRef?: React.MutableRefObject<EditorApi | null>;
}

export function CodeEditor({ value, onChange, diagnostics, onSave, apiRef }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const cb = useRef({ onChange, onSave }); cb.current = { onChange, onSave };
  const readOnly = useRef(new Compartment());

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(), foldGutter(), lintGutter(), highlightActiveLineGutter(), history(), drawSelection(), indentOnInput(),
          bracketMatching(), closeBrackets(), highlightActiveLine(), highlightSelectionMatches(),
          cpp(), syntaxHighlighting(highlight), theme, EditorState.tabSize.of(2),
          autocompletion({ override: [arduinoCompletions], icons: false }),
          keymap.of([
            { key: 'Mod-s', preventDefault: true, run: () => { cb.current.onSave?.(); return true; } },
            indentWithTab, ...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...searchKeymap, ...completionKeymap,
          ]),
          readOnly.current.of(EditorState.readOnly.of(false)),
          EditorView.updateListener.of(u => { if (u.docChanged) cb.current.onChange(u.state.doc.toString()); }),
        ],
      }),
    });
    view.current = v;
    if (apiRef) apiRef.current = {
      goto(line, col = 1) {
        const l = v.state.doc.line(Math.max(1, Math.min(line, v.state.doc.lines)));
        const pos = Math.min(l.to, l.from + col - 1);
        v.dispatch({ selection: { anchor: pos }, scrollIntoView: true }); v.focus();
      },
      selectAll() { v.dispatch({ selection: { anchor: 0, head: v.state.doc.length } }); v.focus(); },
    };
    return () => v.destroy();
  }, []);

  // external value changes (loading an example) replace the document
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const doc = v.state.doc;
    const diags: CmDiagnostic[] = diagnostics.filter(d => d.severity !== 'note' && d.line <= doc.lines).map(d => {
      const line = doc.line(d.line);
      const from = Math.min(line.to, line.from + Math.max(0, d.col - 1));
      const word = /^\w+/.exec(doc.sliceString(from, line.to))?.[0].length ?? 0;
      return { from, to: Math.max(from + word, from === line.to ? from : from + 1), severity: d.severity as 'error' | 'warning', message: d.message };
    });
    v.dispatch(setDiagnostics(v.state, diags));
  }, [diagnostics]);

  return <div className="cm-host" ref={host} />;
}
