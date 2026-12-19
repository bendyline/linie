import { type ReactNode, type RefObject, useEffect, useId, useRef } from 'react';

export interface DialogProps {
  title: string;
  className?: string;
  /** What the button that closes it says. */
  closeLabel: string;
  /** Gets the focus when it opens. Otherwise the first thing that can have it does. */
  initialFocus?: RefObject<HTMLElement | null> | undefined;
  onClose(): void;
  children: ReactNode;
}

/** A window inside the window. Escape closes it, and the rest waits until then. */
export function Dialog({
  title,
  className = '',
  closeLabel,
  initialFocus,
  onClose,
  children,
}: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (dialog.current?.open) return;
    dialog.current?.showModal();
    initialFocus?.current?.focus();
  }, [initialFocus]);
  const close = () => dialog.current?.close();
  return (
    <dialog
      ref={dialog}
      className={`linie-dialog ${className}`}
      aria-labelledby={titleId}
      // React also reports the end of a dialog that was opened from inside this one.
      onClose={(event) => event.target === event.currentTarget && onClose()}
    >
      <h2 id={titleId}>{title}</h2>
      {children}
      <button type="button" className="linie-close" onClick={close}>
        {closeLabel}
      </button>
      {/* Shown in the corner, but last here: the first button gets the focus when a dialog opens. */}
      <button type="button" className="linie-x" aria-label="Close" title="Close" onClick={close}>
        ×
      </button>
    </dialog>
  );
}
