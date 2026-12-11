import { useEffect, useId, useState, type ReactNode } from 'react';
import { Button, CodeBlock, SegmentedTabs } from '@deepseek-ai/dsh-client-ui-primitives';
import { CircleHelp } from 'lucide-react';
import { translate } from '../locale.js';
import { errorMessage } from '../../shared/types.js';
import type { WorkflowSource } from '../../shared/workflow-types.js';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/shadcn.js';
import css from './workflow-preview.css';

export type WorkflowPreviewMode = 'graph' | 'langx' | 'yaml';

export function WorkflowPreview({ graph, source, loadSource, actions, mode, onModeChange }: {
  graph: ReactNode;
  source?: WorkflowSource;
  loadSource?: (signal: AbortSignal) => Promise<WorkflowSource | string>;
  actions?: ReactNode;
  mode?: WorkflowPreviewMode;
  onModeChange?(mode: WorkflowPreviewMode): void;
}) {
  const id = useId();
  const [localMode, setLocalMode] = useState<WorkflowPreviewMode>('graph');
  const [loadedSource, setLoadedSource] = useState<WorkflowSource>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const view = mode ?? localMode;
  const definitionSource = source ?? loadedSource;
  const sourceLanguage = definitionSource?.sourceLanguage ?? 'yaml';
  const langxSource = definitionSource
    ? sourceLanguage === 'langx' ? definitionSource.source : definitionSource.canonicalLangxSource
    : undefined;
  const yamlSource = definitionSource
    ? sourceLanguage === 'langx' ? definitionSource.compiledSource : definitionSource.source
    : undefined;

  useEffect(() => {
    if (view === 'graph' || definitionSource !== undefined || !loadSource) return;
    const controller = new AbortController();
    setError('');
    void loadSource(controller.signal).then((value) => {
      if (!controller.signal.aborted) setLoadedSource(typeof value === 'string' ? { source: value } : value);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [view, definitionSource, loadSource, retry]);

  return <div className="af-workflow-preview">
    <style>{css}</style>
    <div className="af-workflow-preview-toolbar">
      <div className="af-workflow-preview-nav">
        <SegmentedTabs<WorkflowPreviewMode> value={view} onChange={onModeChange ?? setLocalMode} size="sm"
          label={translate('library.previewMode')} items={[
            { value: 'graph', label: translate('workflow.previewGraph'), id: `${id}-graph-tab`, panelId: `${id}-graph` },
            { value: 'langx', label: translate('workflow.previewLangX'), id: `${id}-langx-tab`, panelId: `${id}-langx` },
            { value: 'yaml', label: translate('workflow.previewYaml'), id: `${id}-yaml-tab`, panelId: `${id}-yaml` },
          ]} />
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" className="af-workflow-preview-help" aria-label={translate('library.langxHelpTitle')}
              title={translate('library.langxHelpTitle')} icon={<CircleHelp size={15} aria-hidden />} />
          </PopoverTrigger>
          <PopoverContent className="af-workflow-preview-help-content" sideOffset={8}>
            <strong>{translate('library.langxHelpTitle')}</strong>
            <p>{translate('library.langxHelpDescription')}</p>
          </PopoverContent>
        </Popover>
      </div>
      {actions}
    </div>
    <div id={`${id}-graph`} role="tabpanel" aria-labelledby={`${id}-graph-tab`} hidden={view !== 'graph'}>{graph}</div>
    <div id={`${id}-langx`} className="af-workflow-preview-source" role="tabpanel" tabIndex={0}
      aria-labelledby={`${id}-langx-tab`} hidden={view !== 'langx'}>
      {view === 'langx' && <WorkflowSourceCode source={langxSource} language="markdown" error={error}
        unavailable={definitionSource ? translate('library.langxNotAvailable') : ''}
        retry={() => setRetry(value => value + 1)} actions={Boolean(actions)} />}
    </div>
    <div id={`${id}-yaml`} className="af-workflow-preview-source" role="tabpanel" tabIndex={0}
      aria-labelledby={`${id}-yaml-tab`} hidden={view !== 'yaml'}>
      {view === 'yaml' && <WorkflowSourceCode source={yamlSource} language="yaml" error={error}
        unavailable={definitionSource ? translate('library.yamlNotAvailable') : ''}
        retry={() => setRetry(value => value + 1)} actions={Boolean(actions)} />}
    </div>
  </div>;
}

function WorkflowSourceCode({ source, language, error, unavailable, retry, actions }: {
  source?: string; language: 'markdown' | 'yaml'; error: string; unavailable?: string; retry(): void; actions: boolean;
}) {
  const copyLabel = translate('common.copy');
  const copiedLabel = translate('library.copied');
  if (source) return <CodeBlock code={source} lang={language} showHeader={!actions} lineNumbers copyLabel={copyLabel} copiedLabel={copiedLabel} />;
  if (error) return <div className="af-workflow-preview-status" role="alert">{error}
    <Button size="sm" variant="outline" onClick={retry}>{translate('common.retry')}</Button>
  </div>;
  if (unavailable) return <div className="af-workflow-preview-status" role="status">{unavailable}</div>;
  return <div className="af-workflow-preview-status" role="status">{translate('workflow.loading')}</div>;
}
