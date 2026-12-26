import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { AwapiApi } from '@awapi/shared';

import { ShellIntegrationSection } from './ShellIntegrationSection.js';

describe('<ShellIntegrationSection />', () => {
  afterEach(() => {
    delete (window as { awapi?: AwapiApi }).awapi;
  });

  it('adds and removes the menu entries', async () => {
    let installed = false;
    const shell = {
      status: vi.fn(() => Promise.resolve(installed)),
      register: vi.fn(() => Promise.resolve(void (installed = true))),
      unregister: vi.fn(() => Promise.resolve(void (installed = false))),
    };
    window.awapi = { shell } as unknown as AwapiApi;
    render(<ShellIntegrationSection fileManager="Finder" />);
    const button = await screen.findByRole('button', { name: 'Add to Finder menu' });
    await vi.waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove from Finder menu' }));
    await screen.findByRole('button', { name: 'Add to Finder menu' });
    expect(shell.unregister).toHaveBeenCalledOnce();
  });

  it('shows why adding failed', async () => {
    const shell = {
      status: () => Promise.resolve(false),
      register: () => Promise.reject(new Error('Move AwapiCompare first')),
    };
    window.awapi = { shell } as unknown as AwapiApi;
    render(<ShellIntegrationSection fileManager="Finder" />);
    const button = screen.getByRole('button');
    await vi.waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    expect((await screen.findByRole('alert')).textContent).toContain('Move AwapiCompare first');
  });
});
