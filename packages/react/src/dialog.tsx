import { type ReactNode, useEffect, useId, useRef } from 'react';

export interface DialogProps {
  title: string;
  className?: string;
  /** What the button that closes it says. */
  closeLabel: string;
  onClose(): void;
  children: ReactNode;
}

/** A window inside the window. Escape closes it, and the rest waits until then. */
export function Dialog({ title, className = '', closeLabel, onClose, children }: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  const close = () => dialog.current?.close();
  return (
    <dialog
      ref={dialog}
      className={`linie-dialog ${className}`}
      aria-labelledby={titleId}
      onClose={onClose}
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
