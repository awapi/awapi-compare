import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { AwapiApi, UpdaterCheckResult } from '@awapi/shared';

import { UpdateCheckDialog } from './UpdateCheckDialog.js';

function show(result: UpdaterCheckResult, download = vi.fn().mockResolvedValue(undefined)) {
  const openExternal = vi.fn().mockResolvedValue(undefined);
  const onInstall = vi.fn().mockResolvedValue(undefined);
  window.awapi = { updater: { download }, app: { openExternal } } as unknown as AwapiApi;
  render(<UpdateCheckDialog result={result} onClose={vi.fn()} onInstall={onInstall} />);
  return { openExternal, onInstall };
}

const UPDATE = { available: true, version: '1.0.0', url: 'https://example.test/r' };

describe('<UpdateCheckDialog />', () => {
  afterEach(() => {
    delete (window as { awapi?: AwapiApi }).awapi;
  });

  it('links to the download page where the app cannot update itself', () => {
    const { openExternal } = show({ ...UPDATE, canInstall: false });
    expect(screen.queryByRole('button', { name: 'Download and install' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open download page' }));
    expect(openExternal).toHaveBeenCalledWith(UPDATE.url);
  });

  it('downloads, then restarts on request', async () => {
    const { onInstall } = show({ ...UPDATE, canInstall: true });
    fireEvent.click(screen.getByRole('button', { name: 'Download and install' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Restart now' }));
    expect(onInstall).toHaveBeenCalledOnce();
  });

  it('shows a failed download and offers the download page', async () => {
    show({ ...UPDATE, canInstall: true }, vi.fn().mockRejectedValue(new Error('disk full')));
    fireEvent.click(screen.getByRole('button', { name: 'Download and install' }));
    expect((await screen.findByRole('alert')).textContent).toContain('disk full');
    expect(screen.getByRole('button', { name: 'Open download page' })).toBeTruthy();
  });

  it('distinguishes a failed check from being up to date', () => {
    show({ available: false, error: 'offline' });
    expect(screen.getByText(/Could not check for updates: offline/)).toBeTruthy();
  });
});
