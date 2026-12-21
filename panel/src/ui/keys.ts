import { useEffect, useRef } from 'react';

const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/**
 * Keys that do something on the screen that is open. A key means nothing while
 * a person types, while a dialog is open, or with a modifier held, so no key
 * ever takes a letter away from a text field or a shortcut away from the browser.
 */
export function useKeys(keys: Record<string, (event: KeyboardEvent) => void>, on = true): void {
  const latest = useRef(keys);
  latest.current = keys;
  useEffect(() => {
    if (!on) return;
    const pressed = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || typing(event.target) || document.querySelector('[role=dialog],[role=alertdialog]')) return;
      const act = latest.current[event.key];
      if (!act) return;
      event.preventDefault();
      act(event);
    };
    addEventListener('keydown', pressed);
    return () => removeEventListener('keydown', pressed);
  }, [on]);
}

/** Bring a part of the page into view and mark it for a moment, so the eye finds it. */
export function show(id: string): boolean {
  const part = document.getElementById(id);
  if (!part) return false;
  part.scrollIntoView({ block: 'center', behavior: 'smooth' });
  for (const last of document.querySelectorAll('[data-shown]')) last.removeAttribute('data-shown');
  // Reading the layout between the two makes the mark start again when the same part is shown twice.
  void part.offsetWidth;
  part.setAttribute('data-shown', '');
  return true;
}
