import { useEffect, useState } from 'react';
import type { JSX } from 'react';

export interface ShellIntegrationSectionProps {
  fileManager: 'Finder' | 'Explorer';
}

/**
 * Adds or removes the file manager's right-click entries. Unlike the other
 * preferences this takes effect at once, not on Save.
 */
export function ShellIntegrationSection({
  fileManager,
}: ShellIntegrationSectionProps): JSX.Element {
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void window.awapi?.shell.status().then(
      (value) => {
        if (!cancelled) setInstalled(value);
      },
      () => {
        if (!cancelled) setInstalled(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const toggle = async (): Promise<void> => {
    if (!window.awapi) return;
    setBusy(true);
    setError(null);
    try {
      if (installed) await window.awapi.shell.unregister();
      else await window.awapi.shell.register();
      setInstalled(await window.awapi.shell.status());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <fieldset className="awapi-prefs__group">
      <legend>{fileManager}</legend>
      <p className="awapi-modal__hint">
        Right-click files or folders in {fileManager} to select a left side and compare.
      </p>
      <div>
        <button
          type="button"
          disabled={busy || installed === null}
          onClick={() => void toggle()}
        >
          {installed ? `Remove from ${fileManager} menu` : `Add to ${fileManager} menu`}
        </button>
      </div>
      {error ? (
        <p role="alert" className="awapi-compare-body__error">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
