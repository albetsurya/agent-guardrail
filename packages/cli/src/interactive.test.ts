import { describe, expect, it } from 'vitest';
import { ApprovalRequiredError } from '@agent-guardrail/core';
import { Readable, Writable } from 'node:stream';
import { requireHumanConfirmation } from './interactive.js';

describe('interactive human approval', () => {
  it('rejects approval when stdin is not a TTY', async () => {
    const input = Readable.from(['yes\n']) as Readable & { isTTY?: boolean };
    const output = new Writable({
      write(_chunk, _encoding, callback) {
        callback();
      },
    });

    await expect(requireHumanConfirmation('Approve?', { input, output })).rejects.toBeInstanceOf(
      ApprovalRequiredError,
    );
  });
});
