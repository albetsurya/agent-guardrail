import { stdin as defaultInput, stdout as defaultOutput } from 'node:process';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { ApprovalRequiredError, type Brief, type Project, type ProjectStore, type Scope } from '@agent-guardrail/core';

export interface InteractiveStreams {
  input?: Readable & { isTTY?: boolean };
  output?: Writable;
}

function splitList(raw: string): string[] {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0 && item.toLowerCase() !== 'defer');
}

export function createLinePrompter(input: Readable, output: Writable) {
  const rl = createInterface({ input, output, terminal: Boolean((input as { isTTY?: boolean }).isTTY) });
  const bufferedLines: string[] = [];
  const waiters: Array<(line: string) => void> = [];
  let closed = false;

  rl.on('line', (line) => {
    const waiter = waiters.shift();
    if (waiter) {
      waiter(line);
    } else {
      bufferedLines.push(line);
    }
  });

  rl.on('close', () => {
    closed = true;
    while (waiters.length > 0) {
      waiters.shift()?.('');
    }
  });

  return {
    async ask(prompt: string): Promise<string> {
      output.write(prompt);
      const queued = bufferedLines.shift();
      if (queued !== undefined) return queued;
      if (closed) return '';
      return new Promise<string>((resolve) => {
        waiters.push(resolve);
      });
    },
    close(): void {
      rl.close();
    },
  };
}

export async function requireHumanConfirmation(promptMessage: string, streams: InteractiveStreams = {}): Promise<void> {
  const input = streams.input ?? defaultInput;
  const output = streams.output ?? defaultOutput;
  if (!input.isTTY) {
    throw new ApprovalRequiredError('Explicit human confirmation requires an interactive terminal (TTY).');
  }

  const prompter = createLinePrompter(input, output);
  try {
    const answer = (await prompter.ask(`${promptMessage} [y/N]: `)).trim().toLowerCase();
    if (answer !== 'y' && answer !== 'yes') {
      throw new ApprovalRequiredError('Confirmation declined by user.');
    }
  } finally {
    prompter.close();
  }
}

export interface KickoffResult {
  project: Project;
  brief: Brief;
  scope: Scope;
}

export async function runInteractiveKickoff(
  store: ProjectStore,
  defaultName: string,
  overwrite: boolean,
  streams: InteractiveStreams = {},
): Promise<KickoffResult> {
  const input = streams.input ?? defaultInput;
  const output = streams.output ?? defaultOutput;
  const prompter = createLinePrompter(input, output);

  try {
    output.write("Let's align on what you are building before writing code. Press Enter to accept a default.\n");

    const nameRaw = (await prompter.ask(`1. Project name [${defaultName}]: `)).trim();
    const projectName = nameRaw || defaultName;
    const project = await store.initialize(projectName, overwrite);

    output.write('\nWhy this matters: knowing the outcome prevents the AI agent from building the wrong thing.\n');
    const outcome = (await prompter.ask('2. In one sentence, what should work when the MVP succeeds?: ')).trim();

    output.write('\nWhy this matters: user focus keeps flows simple.\n');
    const targetUser = (await prompter.ask('3. Who is the primary user? [Solo builders]: ')).trim() || 'Solo builders';

    output.write('\nWhy this matters: naming the pain clarifies what to prioritize.\n');
    const problem = (await prompter.ask('4. What problem does this solve today?: ')).trim();

    const brief = await store.saveBrief({
      outcome,
      target_user: targetUser,
      problem,
    });

    output.write('\nWhy this matters: a small MVP boundary stops scope creep.\n');
    const inScopeRaw = (await prompter.ask('5. List MVP features (comma-separated): ')).trim();
    const nonGoalsRaw = (await prompter.ask('6. List explicit non-goals or type "defer" [defer]: ')).trim();

    const scope = await store.saveScope(splitList(inScopeRaw), splitList(nonGoalsRaw), []);

    let finalBrief = brief;
    let finalScope = scope;

    if (outcome && targetUser && problem) {
      if (input.isTTY) {
        const approveBriefAns = (await prompter.ask('\nApprove this project brief now? [y/N]: ')).trim().toLowerCase();
        if (approveBriefAns === 'y' || approveBriefAns === 'yes') {
          finalBrief = await store.approveBrief(true);
        }
      } else {
        output.write('Brief approval skipped: explicit approval requires an interactive terminal (TTY).\n');
      }
    }

    if (scope.in_scope.length > 0) {
      if (input.isTTY) {
        const approveScopeAns = (await prompter.ask('Approve this MVP scope boundary now? [y/N]: '))
          .trim()
          .toLowerCase();
        if (approveScopeAns === 'y' || approveScopeAns === 'yes') {
          finalScope = await store.approveScope(true);
        }
      } else {
        output.write('Scope approval skipped: explicit approval requires an interactive terminal (TTY).\n');
      }
    }

    return { project, brief: finalBrief, scope: finalScope };
  } finally {
    prompter.close();
  }
}
