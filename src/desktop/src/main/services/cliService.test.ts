import { describe, expect, it } from 'vitest';

import { CliService } from './cliService.js';
import { NotImplementedError } from './errors.js';

describe('CliService', () => {
  it('handoff is deferred to Phase 10', () => {
    expect(() => new CliService().handoff({ left: '/a', right: '/b' })).toThrow(
      NotImplementedError,
    );
  });
});
