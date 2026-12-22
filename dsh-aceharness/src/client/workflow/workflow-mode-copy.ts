import { translate, type AceFlowLocale } from '../locale.js';
import { opcPresetDescription, opcPresetName, workflowPresetDescription, workflowPresetName } from '../../shared/workflow-mode.js';

export function registerWorkflowModeCopy(locale: AceFlowLocale) {
  // The native preset renderer treats custom roster names as literal text.
  const surfaces = '[class*="_seatLabel"], [class*="_itemName"], [class*="_itemDesc"], [class*="AgentPresetLabel"], [class*="_cardName"], [class*="_cardDesc"], [title]';
  const translated = new Map<Text, { original: string; rendered: string }>();
  const attributes = new Map<Element, Map<string, { original: string; rendered: string }>>();
  let frame = 0;
  const pending = new Set<Element>();
  let full = true;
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
    const targets = full ? Array.from(document.querySelectorAll(surfaces)) : Array.from(pending);
    pending.clear();
    full = false;
    for (const element of targets) {
      if (!element.isConnected) continue;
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
  // Streaming text should not cause a scan of every titled element in chat.
  const observer = new MutationObserver(changes => {
    if (full) return;
    for (const change of changes) {
      const target = change.target instanceof Element ? change.target : change.target.parentElement;
      if (target?.matches(surfaces)) pending.add(target);
      for (const node of Array.from(change.addedNodes)) {
        if (!(node instanceof Element)) continue;
        if (node.matches(surfaces)) pending.add(node);
        node.querySelectorAll(surfaces).forEach(element => pending.add(element));
      }
    }
    if (pending.size || Array.from(translated.keys()).some(node => !node.isConnected)
      || Array.from(attributes.keys()).some(element => !element.isConnected)) schedule();
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['title', 'aria-label'] });
  const unsubscribe = locale.subscribe(() => { full = true; schedule(); });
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
