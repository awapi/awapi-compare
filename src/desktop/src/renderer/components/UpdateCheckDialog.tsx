import { useState } from 'react';
import type { JSX } from 'react';
import type { UpdaterCheckResult } from '@awapi/shared';

export interface UpdateCheckDialogProps {
  result: UpdaterCheckResult;
  onClose(): void;
  /**
   * Quit and install the downloaded update. Resolves without quitting when
   * the user cancels at an unsaved-changes prompt.
   */
  onInstall(): Promise<void>;
}

type Phase = 'idle' | 'downloading' | 'downloaded';

export function UpdateCheckDialog(props: UpdateCheckDialogProps): JSX.Element {
  const { result, onClose, onInstall } = props;
  const { available, version, url, canInstall } = result;
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<void> | undefined): Promise<boolean> => {
    setError(null);
    try {
      await action();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    }
  };

  const download = async (): Promise<void> => {
    setPhase('downloading');
    const ok = await run(() => window.awapi?.updater.download());
    setPhase(ok ? 'downloaded' : 'idle');
  };

  const showInstall = available && canInstall === true && phase !== 'downloaded';
  // Also the way out when installing in place failed.
  const showLink = available && url && (canInstall !== true || error !== null);

  return (
    <div
      className="awapi-modal__backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="awapi-modal awapi-modal--small"
        role="dialog"
        aria-modal="true"
        aria-label="Check for Updates"
      >
        <header className="awapi-modal__header">
          <h2>Check for Updates</h2>
          <button
            type="button"
            className="awapi-modal__close"
            onClick={onClose}
            aria-label="Close"
          >
            ×
          </button>
        </header>
        <div className="awapi-modal__body">
          {result.error !== undefined ? (
            <p>Could not check for updates: {result.error}</p>
          ) : phase === 'downloaded' ? (
            <p>
              Version <strong>{version}</strong> is ready. It is installed when you restart or
              quit the app.
            </p>
          ) : available ? (
            <p>
              Version <strong>{version}</strong> is available.
            </p>
          ) : (
            <p>You&rsquo;re up to date.</p>
          )}
          {error !== null ? (
            <p role="alert" className="awapi-compare-body__error">
              {error}
            </p>
          ) : null}
        </div>
        <footer className="awapi-modal__footer">
          {showLink ? (
            <button
              type="button"
              className={showInstall ? undefined : 'awapi-button--primary'}
              onClick={() => void window.awapi?.app?.openExternal?.(url)}
            >
              Open download page
            </button>
          ) : null}
          {showInstall ? (
            <button
              type="button"
              className="awapi-button--primary"
              disabled={phase === 'downloading'}
              onClick={() => void download()}
            >
              {phase === 'downloading' ? 'Downloading…' : 'Download and install'}
            </button>
          ) : null}
          {phase === 'downloaded' ? (
            <button
              type="button"
              className="awapi-button--primary"
              onClick={() => void run(onInstall)}
            >
              Restart now
            </button>
          ) : null}
          <button type="button" onClick={onClose}>
            {phase === 'downloaded' ? 'Later' : 'Close'}
          </button>
        </footer>
      </div>
    </div>
  );
}
