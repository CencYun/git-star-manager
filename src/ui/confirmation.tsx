import { useEffect, useId, useRef, useState } from 'react';
import { Button } from './primitives';
import { useUI } from './provider';

/** Native <dialog> keeps focus and Escape handling inside both extension pages and cross-origin iframes. */
export function useConfirmation() {
  const { t } = useUI();
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const resolve = useRef<((accepted: boolean) => void) | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (message && dialog.current && !dialog.current.open)
      dialog.current.showModal();
  }, [message]);
  useEffect(
    () => () => {
      resolve.current?.(false);
    },
    [],
  );

  function finish(accepted: boolean) {
    dialog.current?.close();
    resolve.current?.(accepted);
    resolve.current = null;
    setMessage(null);
  }

  function confirm(description: string): Promise<boolean> {
    if (resolve.current) return Promise.resolve(false);
    return new Promise<boolean>((complete) => {
      resolve.current = complete;
      setMessage(description);
    });
  }

  const confirmation = (
    <dialog
      ref={dialog}
      className="sm-confirm-dialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-message`}
      onCancel={(event) => {
        event.preventDefault();
        finish(false);
      }}
    >
      <h2 id={`${id}-title`}>{t.confirmTitle}</h2>
      <p id={`${id}-message`}>{message}</p>
      <div className="sm-button-row">
        <Button autoFocus onClick={() => finish(false)}>
          {t.cancel}
        </Button>
        <Button variant="primary" onClick={() => finish(true)}>
          {t.continue}
        </Button>
      </div>
    </dialog>
  );
  return { confirm, confirmation };
}
