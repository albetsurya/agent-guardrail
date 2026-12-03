import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { ApprovalRequiredError } from './errors.js';

/**
 * Collects approval from the process-owned interactive terminal.
 * This is a local workflow boundary, not cryptographic proof of human identity.
 */
export async function requireCoreTerminalApproval(prompt: string): Promise<void> {
  if (!stdin.isTTY || !stdout.isTTY) {
    throw new ApprovalRequiredError('Approval requires an interactive terminal owned by the AgentGuardrail process.');
  }

  const readline = createInterface({ input: stdin, output: stdout });
  try {
    const answer = (await readline.question(`${prompt} [y/N]: `)).trim().toLowerCase();
    if (answer !== 'y' && answer !== 'yes') {
      throw new ApprovalRequiredError('Approval was not explicitly confirmed.');
    }
  } finally {
    readline.close();
  }
}
