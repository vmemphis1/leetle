import { useEffect, useRef } from 'react';
import { EditorState, Compartment } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
  rectangularSelection,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from '@codemirror/commands';
import {
  bracketMatching,
  indentOnInput,
  syntaxHighlighting,
  HighlightStyle,
  indentUnit,
} from '@codemirror/language';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { tags } from '@lezer/highlight';
import type { Language } from '../types';

interface CodeEditorProps {
  value: string;
  language: Language;
  isDark: boolean;
  readOnly?: boolean;
  onChange: (nextCode: string) => void;
  onSubmitShortcut: () => void;
  onTestSamplesShortcut: () => void;
}

const lightHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: '#7c3aed', fontWeight: '600' },
  { tag: [tags.name, tags.deleted, tags.character, tags.macroName], color: '#18181b' },
  { tag: [tags.function(tags.variableName), tags.labelName], color: '#0369a1' },
  { tag: [tags.color, tags.constant(tags.name), tags.standard(tags.name)], color: '#b45309' },
  { tag: [tags.definition(tags.name), tags.separator], color: '#18181b' },
  { tag: [tags.typeName, tags.className, tags.number, tags.changed, tags.annotation, tags.modifier, tags.self, tags.namespace], color: '#0f766e' },
  { tag: [tags.operator, tags.operatorKeyword], color: '#52525b' },
  { tag: [tags.meta, tags.comment], color: '#71717a', fontStyle: 'italic' },
  { tag: [tags.string, tags.inserted], color: '#15803d' },
  { tag: [tags.bool, tags.null], color: '#c2410c', fontWeight: '600' },
]);

const darkHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: '#c084fc', fontWeight: '600' },
  { tag: [tags.name, tags.deleted, tags.character, tags.macroName], color: '#e4e4e7' },
  { tag: [tags.function(tags.variableName), tags.labelName], color: '#38bdf8' },
  { tag: [tags.color, tags.constant(tags.name), tags.standard(tags.name)], color: '#fbbf24' },
  { tag: [tags.definition(tags.name), tags.separator], color: '#f4f4f5' },
  { tag: [tags.typeName, tags.className, tags.number, tags.changed, tags.annotation, tags.modifier, tags.self, tags.namespace], color: '#2dd4bf' },
  { tag: [tags.operator, tags.operatorKeyword], color: '#a1a1aa' },
  { tag: [tags.meta, tags.comment], color: '#71717a', fontStyle: 'italic' },
  { tag: [tags.string, tags.inserted], color: '#4ade80' },
  { tag: [tags.bool, tags.null], color: '#fb923c', fontWeight: '600' },
]);

function makeTheme(isDark: boolean) {
  return EditorView.theme(
    {
      '&': {
        height: '100%',
        fontSize: '14px',
        fontFamily: 'var(--font-mono)',
        backgroundColor: 'var(--surface-editor)',
        color: 'var(--text-primary)',
      },
      '.cm-scroller': {
        overflow: 'auto',
        lineHeight: '1.65',
        paddingBlock: '12px',
      },
      '.cm-content': {
        caretColor: 'var(--accent-green)',
        paddingInlineEnd: '16px',
      },
      '.cm-cursor, .cm-dropCursor': {
        borderLeftColor: 'var(--accent-green)',
        borderLeftWidth: '2px',
      },
      '.cm-gutters': {
        backgroundColor: 'var(--surface-editor)',
        color: 'var(--text-muted)',
        border: 'none',
        paddingInlineStart: '8px',
        paddingInlineEnd: '12px',
        userSelect: 'none',
      },
      '.cm-activeLine': {
        backgroundColor: isDark ? 'rgba(255, 255, 255, 0.035)' : 'rgba(15, 23, 42, 0.035)',
      },
      '.cm-activeLineGutter': {
        backgroundColor: 'transparent',
        color: 'var(--text-primary)',
        fontWeight: '600',
      },
      '&.cm-focused': {
        outline: 'none',
      },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
        backgroundColor: isDark ? 'rgba(34, 197, 94, 0.25)' : 'rgba(22, 163, 74, 0.18)',
      },
      '.cm-matchingBracket': {
        backgroundColor: isDark ? 'rgba(56, 189, 248, 0.22)' : 'rgba(2, 132, 199, 0.16)',
        outline: '1px solid var(--accent-blue)',
        borderRadius: '2px',
      },
    },
    { dark: isDark },
  );
}

function getLangExtension(language: Language) {
  if (language === 'python') return [python(), indentUnit.of('    ')];
  if (language === 'typescript') return [javascript({ typescript: true }), indentUnit.of('  ')];
  return [javascript(), indentUnit.of('  ')];
}

export function CodeEditor({
  value,
  language,
  isDark,
  readOnly = false,
  onChange,
  onSubmitShortcut,
  onTestSamplesShortcut,
}: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const langCompartment = useRef(new Compartment());
  const themeCompartment = useRef(new Compartment());
  const readOnlyCompartment = useRef(new Compartment());

  const callbacksRef = useRef({ onChange, onSubmitShortcut, onTestSamplesShortcut });
  callbacksRef.current = { onChange, onSubmitShortcut, onTestSamplesShortcut };

  useEffect(() => {
    if (!hostRef.current) return;

    const shortcuts = keymap.of([
      {
        key: 'Mod-Enter',
        run: () => {
          callbacksRef.current.onSubmitShortcut();
          return true;
        },
      },
      {
        key: 'Mod-Shift-Enter',
        run: () => {
          callbacksRef.current.onTestSamplesShortcut();
          return true;
        },
      },
    ]);

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        drawSelection(),
        rectangularSelection(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        shortcuts,
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
        langCompartment.current.of(getLangExtension(language)),
        themeCompartment.current.of([
          makeTheme(isDark),
          syntaxHighlighting(isDark ? darkHighlight : lightHighlight),
        ]),
        readOnlyCompartment.current.of(EditorState.readOnly.of(readOnly)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            callbacksRef.current.onChange(update.state.doc.toString());
          }
        }),
        EditorView.contentAttributes.of({
          'aria-label': 'Code editor',
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: hostRef.current,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Mount once; reconfigure compartments and doc updates via effects below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: langCompartment.current.reconfigure(getLangExtension(language)),
    });
  }, [language]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeCompartment.current.reconfigure([
        makeTheme(isDark),
        syntaxHighlighting(isDark ? darkHighlight : lightHighlight),
      ]),
    });
  }, [isDark]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompartment.current.reconfigure(EditorState.readOnly.of(readOnly)),
    });
  }, [readOnly]);

  return <div ref={hostRef} className="code-editor-host" />;
}
