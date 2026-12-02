import { Readable, Writable } from 'node:stream';
import { ApprovalRequiredError, type ProjectStore } from '@agent-guardrail/core';
import { describe, expect, it, vi } from 'vitest';
import { requireHumanConfirmation, runInteractiveKickoff } from './interactive.js';

describe('interactive human approval', () => {
  it('rejects approval when stdin is not a TTY', async () => {
    const input = Readable.from(['yes\\n']) as Readable & { isTTY?: boolean };
    const output = new Writable({
      write(_chunk, _encoding, callback) {
        callback();
      },
    });

    await expect(requireHumanConfirmation('Approve?', { input, output })).rejects.toBeInstanceOf(
      ApprovalRequiredError,
    );
  });

  it('does not approve brief or scope from piped kickoff input', async () => {
    const approveBrief = vi.fn(async () => ({}));
    const approveScope = vi.fn(async () => ({}));
    const store = {
      initialize: vi.fn(async () => ({})),
      saveBrief: vi.fn(async () => ({})),
      saveScope: vi.fn(async () => ({ in_scope: ['Book tracking'] })),
      approveBrief,
      approveScope,
    } as unknown as ProjectStore;
    let outputText = '';
    const output = new Writable({
      write(chunk, _encoding, callback) {
        outputText += chunk.toString();
        callback();
      },
    });
    const input = Readable.from([
      'Reading Tracker\\nOutcome\\nSolo readers\\nScattered reading notes\\nBook tracking\\nSocial feed\\nyes\\nyes\\n',
    ]) as Readable & { isTTY?: boolean };

    await runInteractiveKickoff(store, 'Untitled', false, { input, output });

    expect(approveBrief).not.toHaveBeenCalled();
    expect(approveScope).not.toHaveBeenCalled();
    expect(outputText).toContain('Brief approval skipped');
    expect(outputText).toContain('Scope approval skipped');
  });
});
