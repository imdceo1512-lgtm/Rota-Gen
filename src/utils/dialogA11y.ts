import type { KeyboardEvent, RefObject } from 'react';
import { useLayoutEffect } from 'react';

/**
 * Trap keyboard focus within an open modal dialog and restore focus on close.
 */
export function useDialogFocus(
  isOpen: boolean,
  dialogRef: RefObject<HTMLElement | null>,
  initialSelector?: string
): void {
  useLayoutEffect(() => {
    if (!isOpen) return;
    const opener = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    const initial = initialSelector ? dialog?.querySelector<HTMLElement>(initialSelector) : null;
    (initial ?? dialog)?.focus({ preventScroll: true });
    return () => {
      if (opener && opener !== document.body && opener.isConnected) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [isOpen, dialogRef, initialSelector]);
}

/**
 * Handle Escape dismissal and Tab cycling inside an accessible modal dialog.
 */
export function handleDialogKeyDown(
  event: KeyboardEvent<HTMLElement>,
  busy: boolean,
  onClose: () => void
): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    if (!busy) onClose();
    return;
  }
  if (event.key !== 'Tab') return;
  const focusables = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(
      'input:enabled, select:enabled, textarea:enabled, button:enabled, a[href], [tabindex="0"]'
    )
  ).filter((el) => el.getClientRects().length > 0);
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (!first || !last) {
    event.preventDefault();
    return;
  }
  const bound = event.shiftKey ? first : last;
  if (document.activeElement === event.currentTarget || document.activeElement === bound) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}
