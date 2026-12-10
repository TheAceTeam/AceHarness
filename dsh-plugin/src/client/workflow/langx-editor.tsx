import { useEffect, useRef } from 'react';
import MonacoEditor, { type BeforeMount, type OnMount } from '@monaco-editor/react';
import { getLangxCompletions, getLangxDefinition, getLangxHover, getLangxReferences, getLangxSemanticTokens, LANGX_SEMANTIC_TOKEN_MODIFIERS, LANGX_SEMANTIC_TOKEN_TYPES } from '../langx/lsp/service.js';
import { langxMonarchLanguage } from '../langx/highlight/monaco.js';
import { compileLangxWorkflow } from '../../host/workflow/langx-workflow.js';

type MonacoApi = any;
type MonacoEditorInstance = any;

function documentFor(model: any) {
  return { uri: model.uri?.toString?.() ?? 'inmemory://aceflow/workflow.lx', getText: () => model.getValue() };
}

function toLangxPosition(position: { lineNumber: number; column: number }) {
  return { line: position.lineNumber - 1, character: position.column - 1 };
}

function toMonacoRange(range: { start: { line: number; character: number }; end: { line: number; character: number } }) {
  return { startLineNumber: range.start.line + 1, startColumn: range.start.character + 1,
    endLineNumber: range.end.line + 1, endColumn: range.end.character + 1 };
}

function registerLangx(monaco: MonacoApi) {
  if (monaco.__aceflowLangxRegistered) return;
  monaco.__aceflowLangxRegistered = true;
  if (!monaco.languages.getLanguages().some((entry: { id: string }) => entry.id === 'langx')) {
    monaco.languages.register({ id: 'langx', extensions: ['.lx'], aliases: ['langx', 'LangX'] });
  }
  monaco.languages.setMonarchTokensProvider('langx', langxMonarchLanguage);
  monaco.languages.setLanguageConfiguration('langx', {
    comments: { blockComment: ['<!--', '-->'] },
    wordPattern: /[A-Za-z_][A-Za-z0-9_.-]*/,
    brackets: [['(', ')'], ['[', ']'], ['{', '}']],
    autoClosingPairs: [{ open: '(', close: ')' }, { open: '[', close: ']' }, { open: '{', close: '}' }],
  });
  monaco.languages.registerCompletionItemProvider('langx', {
    triggerCharacters: ['<', '&', '|', ','],
    provideCompletionItems(model: any, position: any) {
      const word = model.getWordUntilPosition(position);
      const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber,
        startColumn: word.startColumn, endColumn: word.endColumn };
      return { suggestions: getLangxCompletions(model.getValue()).map((item) => ({
        label: item.label, insertText: item.label, range,
        kind: item.kind === 'Class' ? monaco.languages.CompletionItemKind.Class
          : item.kind === 'Function' ? monaco.languages.CompletionItemKind.Function
            : item.kind === 'Constant' ? monaco.languages.CompletionItemKind.Constant
              : monaco.languages.CompletionItemKind.Reference,
      })) };
    },
  });
  monaco.languages.registerHoverProvider('langx', {
    provideHover(model: any, position: any) {
      const result = getLangxHover(documentFor(model), toLangxPosition(position));
      return result ? { contents: [{ value: result.contents }], range: toMonacoRange(result.range) } : null;
    },
  });
  monaco.languages.registerDefinitionProvider('langx', {
    provideDefinition(model: any, position: any) {
      const result = getLangxDefinition(documentFor(model), toLangxPosition(position));
      return result ? { uri: model.uri, range: toMonacoRange(result.range) } : null;
    },
  });
  monaco.languages.registerReferenceProvider('langx', {
    provideReferences(model: any, position: any, context: { includeDeclaration: boolean }) {
      return getLangxReferences(documentFor(model), toLangxPosition(position), context.includeDeclaration)
        .map((result) => ({ uri: model.uri, range: toMonacoRange(result.range) }));
    },
  });
  monaco.languages.registerDocumentSemanticTokensProvider('langx', {
    getLegend: () => ({ tokenTypes: LANGX_SEMANTIC_TOKEN_TYPES, tokenModifiers: LANGX_SEMANTIC_TOKEN_MODIFIERS }),
    provideDocumentSemanticTokens(model: any) { return { data: new Uint32Array(getLangxSemanticTokens(documentFor(model))) }; },
    releaseDocumentSemanticTokens() {},
  });
}

function updateMarkers(monaco: MonacoApi, editor: MonacoEditorInstance) {
  const model = editor.getModel();
  if (!model) return;
  const source = model.getValue();
  try {
    compileLangxWorkflow(source);
    monaco.editor.setModelMarkers(model, 'aceflow-langx', []);
  } catch (failure) {
    const message = failure instanceof Error ? failure.message : String(failure);
    const line = Math.min(model.getLineCount(), Math.max(1, Number(message.match(/第\s*(\d+)\s*行/u)?.[1] ?? 1)));
    monaco.editor.setModelMarkers(model, 'aceflow-langx', [{
      severity: monaco.MarkerSeverity.Error,
      message,
      startLineNumber: line,
      endLineNumber: line,
      startColumn: 1,
      endColumn: model.getLineMaxColumn(line),
    }]);
  }
}

export function LangxEditor({ value, onChange, ariaLabel }: { value: string; onChange(value: string): void; ariaLabel: string }) {
  const monacoRef = useRef<MonacoApi | null>(null);
  const editorRef = useRef<MonacoEditorInstance | null>(null);
  const beforeMount: BeforeMount = monaco => registerLangx(monaco);
  const onMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    updateMarkers(monaco, editor);
  };
  useEffect(() => {
    if (monacoRef.current && editorRef.current) updateMarkers(monacoRef.current, editorRef.current);
  }, [value]);
  return <div className="afl-langx-editor" aria-label={ariaLabel}>
    <MonacoEditor height="min(56vh, 560px)" language="langx" value={value} beforeMount={beforeMount} onMount={onMount}
      onChange={next => onChange(next ?? '')}
      options={{ minimap: { enabled: false }, fixedOverflowWidgets: true, fontSize: 13, wordWrap: 'on', lineNumbers: 'on',
        scrollBeyondLastLine: false, tabSize: 2, padding: { top: 12, bottom: 18 }, automaticLayout: true }} />
  </div>;
}
