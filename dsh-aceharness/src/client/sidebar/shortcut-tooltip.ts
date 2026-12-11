// DSH suppresses its shortcut tooltips when the sidebar is expanded.
const selector = "[data-slot='sidebar'] [class*='_panelEntryWide'] button[class*='_panelRow'][aria-label]";

function shortcut(target: EventTarget | null) {
  return target instanceof Element ? target.closest<HTMLButtonElement>(selector) : null;
}

export function registerShortcutTooltips() {
  const events = new AbortController();
  const { signal } = events;
  const bubble = document.createElement('div');
  bubble.className = 'af-shortcut-tooltip';
  bubble.id = 'aceflow-shortcut-tooltip';
  bubble.role = 'tooltip';
  bubble.hidden = true;
  document.body.append(bubble);

  let pending: ReturnType<typeof setTimeout> | undefined;
  let hovered: HTMLButtonElement | null = null;
  let anchor: HTMLButtonElement | null = null;

  function hide() {
    clearTimeout(pending);
    if (anchor) {
      const ids = anchor.getAttribute('aria-describedby')?.split(/\s+/u).filter((id) => id && id !== bubble.id) ?? [];
      if (ids.length) anchor.setAttribute('aria-describedby', ids.join(' '));
      else anchor.removeAttribute('aria-describedby');
    }
    anchor = null;
    bubble.hidden = true;
  }

  function show(button: HTMLButtonElement) {
    if (!button.isConnected || !button.getClientRects().length || button.closest('[inert]')) return;
    const label = button.getAttribute('aria-label');
    if (!label) return;
    hide();
    anchor = button;
    bubble.textContent = label;
    bubble.hidden = false;
    const rect = button.getBoundingClientRect();
    const top = rect.bottom + 7 + bubble.offsetHeight <= window.innerHeight - 8;
    const space = window.innerWidth - bubble.offsetWidth - 8;
    const left = Math.max(8, Math.min(space, rect.left + (rect.width - bubble.offsetWidth) / 2));
    bubble.style.left = `${left}px`;
    bubble.style.top = `${top ? rect.bottom + 7 : rect.top - bubble.offsetHeight - 7}px`;
    const describedBy = button.getAttribute('aria-describedby');
    button.setAttribute('aria-describedby', describedBy ? `${describedBy} ${bubble.id}` : bubble.id);
  }

  document.addEventListener('pointerover', (event) => {
    const button = shortcut(event.target);
    if (!button || button === hovered || event.pointerType === 'touch') return;
    hovered = button;
    hide();
    pending = setTimeout(() => show(button), 240);
  }, { signal });
  document.addEventListener('pointerout', (event) => {
    if (!hovered || shortcut(event.target) !== hovered || shortcut(event.relatedTarget) === hovered) return;
    hovered = null;
    hide();
  }, { signal });
  document.addEventListener('focusin', (event) => {
    const button = shortcut(event.target);
    if (button?.matches(':focus-visible')) show(button);
  }, { signal });
  document.addEventListener('focusout', (event) => {
    if (event.target === anchor) hide();
  }, { signal });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hide();
  }, { signal });
  document.addEventListener('pointerdown', hide, { signal });
  document.addEventListener('scroll', hide, { signal, capture: true, passive: true });
  window.addEventListener('resize', hide, { signal, passive: true });

  return () => {
    events.abort();
    hide();
    bubble.remove();
  };
}
