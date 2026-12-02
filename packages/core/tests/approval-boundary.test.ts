import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ApprovalRequiredError, ProjectStore, RevisionConflictError } from '../src/index.js';

describe('Core approval boundary', () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
    root = undefined;
  });

  it('fails closed for brief, scope, and proposal decisions without a process-owned TTY', async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'agent-guardrail-approval-'));
    const store = new ProjectStore(root);
    await store.initialize('Approval boundary fixture');

    const brief = await store.saveBrief({
      outcome: 'Ship a safe feature',
      target_user: 'Developers',
      problem: 'Untrusted agents can expand scope',
    });
    const scope = await store.saveScope(['Core guardrails'], ['Social feed']);
    const proposal = await store.proposeScopeChange(
      'Add social feed',
      'Requested by an agent',
      'Expands product scope',
      ['Social feed'],
    );

    await expect(store.approveBrief(brief.revision)).rejects.toBeInstanceOf(ApprovalRequiredError);
    await expect(store.approveScope(scope.version)).rejects.toBeInstanceOf(ApprovalRequiredError);
    await expect(
      store.decideScopeChange(proposal.id, 'approved', 'Agent requested approval', proposal.revision),
    ).rejects.toBeInstanceOf(ApprovalRequiredError);

    // Legacy positional booleans must never be interpreted as human authorization.
    // At runtime they land in the new revision/note positions and fail closed.
    await expect(store.approveBrief(true as unknown as number)).rejects.toBeInstanceOf(RevisionConflictError);
    await expect(store.approveScope(true as unknown as number)).rejects.toBeInstanceOf(RevisionConflictError);
    await expect(
      store.decideScopeChange(
        proposal.id,
        'approved',
        true as unknown as string,
        'legacy-note' as unknown as number,
      ),
    ).rejects.toBeInstanceOf(RevisionConflictError);

    expect((await store.brief()).status).toBe('draft');
    expect((await store.scope()).status).toBe('draft');
    expect((await store.listProposals())[0]?.status).toBe('pending_approval');

    const scopeRaw = await readFile(path.join(store.stateRoot, 'scope.json'), 'utf8');
    expect(JSON.parse(scopeRaw).in_scope).toEqual(['Core guardrails']);

    // Approved brief content cannot be silently edited or downgraded through a write API.
    const briefRaw = await readFile(path.join(store.stateRoot, 'brief.json'), 'utf8');
    const approvedBrief = { ...JSON.parse(briefRaw), status: 'approved', revision: brief.revision + 1 };
    await writeFile(path.join(store.stateRoot, 'brief.json'), JSON.stringify(approvedBrief), 'utf8');
    await expect(store.saveBrief({ outcome: 'Agent changed the approved outcome' })).rejects.toBeInstanceOf(
      ApprovalRequiredError,
    );
    expect((await store.brief()).outcome).toBe('Ship a safe feature');
    expect((await store.brief()).status).toBe('approved');

    // Model persisted human-approved scope, then verify a non-interactive caller cannot erase it.
    const approvedScope = { ...JSON.parse(scopeRaw), status: 'approved', version: scope.version + 1 };
    await writeFile(path.join(store.stateRoot, 'scope.json'), JSON.stringify(approvedScope), 'utf8');
    await expect(store.initialize('Replacement project', true)).rejects.toBeInstanceOf(ApprovalRequiredError);
    expect((await store.project()).name).toBe('Approval boundary fixture');
    expect((await store.scope()).status).toBe('approved');
    expect((await store.scope()).in_scope).toEqual(['Core guardrails']);
  });
});
