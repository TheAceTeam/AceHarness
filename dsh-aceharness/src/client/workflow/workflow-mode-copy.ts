import { translate, type AceFlowLocale } from '../locale.js';
import { opcPresetDescription, opcPresetName, workflowPresetDescription, workflowPresetName } from '../../shared/workflow-mode.js';

export function registerWorkflowModeCopy(locale: AceFlowLocale) {
  // The native preset renderer treats custom roster names as literal text.
  const surfaces = '[class*="_seatLabel"], [class*="_itemName"], [class*="_itemDesc"], [class*="AgentPresetLabel"], [class*="_cardName"], [class*="_cardDesc"], [title]';
  const translated = new Map<Text, { original: string; rendered: string }>();
  const attributes = new Map<Element, Map<string, { original: string; rendered: string }>>();
  let frame = 0;
  function update() {
    frame = 0;
    const copy = new Map([
      [workflowPresetName, translate('workflowMode.name')],
      [workflowPresetDescription, translate('workflowMode.description')],
      [opcPresetName, translate('opcMode.name')],
      [opcPresetDescription, translate('opcMode.description')],
    ]);
    for (const [node, old] of translated) {
      if (!node.isConnected || node.data !== old.rendered) translated.delete(node);
    }
    for (const element of attributes.keys()) if (!element.isConnected) attributes.delete(element);
    for (const element of Array.from(document.querySelectorAll(surfaces))) {
      for (const key of ['title', 'aria-label']) {
        const value = element.getAttribute(key);
        if (!value) continue;
        const previous = attributes.get(element)?.get(key);
        const original = previous?.rendered === value ? previous.original : value;
        const rendered = [...copy].reduce((text, [from, to]) => text.replace(from, to), original);
        if (rendered === original && !previous) continue;
        if (value !== rendered) element.setAttribute(key, rendered);
        if (!attributes.has(element)) attributes.set(element, new Map());
        attributes.get(element)!.set(key, { original, rendered });
      }
      for (const node of Array.from(element.childNodes)) {
        if (!(node instanceof Text)) continue;
        const original = translated.get(node)?.original ?? node.data;
        const rendered = copy.get(original);
        if (rendered === undefined) continue;
        if (node.data !== rendered) node.data = rendered;
        translated.set(node, { original, rendered });
      }
    }
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['title', 'aria-label'] });
  const unsubscribe = locale.subscribe(schedule);
  schedule();
  return () => {
    observer.disconnect();
    unsubscribe();
    cancelAnimationFrame(frame);
    for (const [node, { original, rendered }] of translated) if (node.data === rendered) node.data = original;
    for (const [element, keys] of attributes) {
      for (const [key, { original, rendered }] of keys) if (element.getAttribute(key) === rendered) element.setAttribute(key, original);
    }
  };
}
