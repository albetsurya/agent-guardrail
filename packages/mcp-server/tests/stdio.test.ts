import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = path.resolve(SERVER_DIR, '..', '..');
const SERVER_ENTRY = path.join(SERVER_DIR, 'dist', 'index.js');

interface JsonRpcResponse {
  jsonrpc: string;
  id?: number;
  result?: {
    protocolVersion?: string;
    capabilities?: Record<string, unknown>;
    serverInfo?: { name: string; version: string };
    tools?: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }>;
    resources?: Array<{ uri: string; name: string }>;
    resourceTemplates?: Array<{ uriTemplate: string; name: string }>;
    prompts?: Array<{ name: string; description?: string }>;
    contents?: Array<{ uri: string; mimeType?: string; text?: string }>;
    messages?: Array<{ role: string; content: { type: string; text: string } }>;
    content?: Array<{ type: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
  error?: { code: number; message: string };
}

class StdioMcpHarness {
  private readonly child;
  private readonly stderrChunks: string[] = [];
  private readonly messages: JsonRpcResponse[] = [];
  private readonly waiters: Array<() => void> = [];
  private buffer = '';
  private nextId = 1;

  constructor(projectRoot: string) {
    this.child = spawn(process.execPath, [SERVER_ENTRY], {
      env: { ...process.env, AGENT_GUARDRAIL_ROOT: projectRoot },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child.stdout.on('data', (chunk: Buffer) => {
      this.buffer += chunk.toString('utf8');
      const lines = this.buffer.split('\n');
      this.buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        this.messages.push(JSON.parse(trimmed) as JsonRpcResponse);
      }
      while (this.waiters.length > 0) {
        this.waiters.shift()?.();
      }
    });
    this.child.stderr.on('data', (chunk: Buffer) => {
      this.stderrChunks.push(chunk.toString('utf8'));
    });
  }

  get stderr(): string {
    return this.stderrChunks.join('');
  }

  async request(method: string, params: Record<string, unknown> = {}): Promise<JsonRpcResponse> {
    const id = this.nextId++;
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    return this.waitForId(id);
  }

  notify(method: string, params?: Record<string, unknown>): void {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, ...(params ? { params } : {}) })}\n`);
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<JsonRpcResponse> {
    return this.request('tools/call', { name, arguments: args });
  }

  private async waitForId(id: number, timeoutMs = 5000): Promise<JsonRpcResponse> {
    const deadline = Date.now() + timeoutMs;
    while (true) {
      const match = this.messages.find((msg) => msg.id === id);
      if (match) return match;
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(`Timed out waiting for JSON-RPC response id=${id}. stderr=${this.stderr}`);
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(remaining, 100));
        this.waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }

  async close(): Promise<number | null> {
    this.child.stdin.end();
    return new Promise<number | null>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.child.kill('SIGKILL');
        reject(new Error('MCP stdio server did not exit promptly after stdin closed.'));
      }, 5000);
      this.child.once('close', (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
  }
}

function parseToolText<T>(response: JsonRpcResponse): T {
  return JSON.parse(response.result?.content?.[0]?.text ?? '{}') as T;
}

describe('AgentGuardrail MCP stdio server', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'agent-guardrail-mcp-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('supports the full end-to-end project journey, resources, prompts, idempotency, and guards over stdio', async () => {
    const mcpPackage = JSON.parse(await readFile(path.join(SERVER_DIR, 'package.json'), 'utf8')) as {
      version: string;
    };
    const client = new StdioMcpHarness(root);
    try {
      const init = await client.request('initialize', {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'vitest-stdio', version: '0.1.0' },
      });
      expect(init.result?.serverInfo).toEqual({ name: 'AgentGuardrail', version: mcpPackage.version });
      expect(init.result?.capabilities).toMatchObject({ tools: {}, resources: {}, prompts: {} });
      expect((init.result as { instructions?: string } | undefined)?.instructions).toContain('guardrail_read');
      client.notify('notifications/initialized');

      // List all 6 consolidated tools
      const listed = await client.request('tools/list');
      const toolNames = (listed.result?.tools ?? []).map((tool) => tool.name);
      expect(toolNames).toHaveLength(6);
      for (const expectedTool of [
        'guardrail_read',
        'guardrail_project',
        'guardrail_plan',
        'guardrail_scope_guard',
        'guardrail_verify',
        'guardrail_handoff',
      ]) {
        expect(toolNames).toContain(expectedTool);
      }

      // Uninitialized call returns PROJECT_NOT_INITIALIZED for compass, while inventory & audit work read-only
      const preInventory = await client.callTool('guardrail_read', { target: 'inventory' });
      expect(preInventory.result?.isError).not.toBe(true);
      expect(parseToolText<{ guardrail_initialized: boolean }>(preInventory).guardrail_initialized).toBe(false);

      const preAudit = await client.callTool('guardrail_read', { target: 'audit' });
      expect(preAudit.result?.isError).not.toBe(true);
      expect(parseToolText<{ findings_count: number }>(preAudit).findings_count).toBe(0);

      const uninit = await client.callTool('guardrail_read', { target: 'compass' });
      expect(uninit.result?.isError).toBe(true);
      expect(parseToolText<{ code: string }>(uninit).code).toBe('PROJECT_NOT_INITIALIZED');

      // Initialize project via MCP tool
      const initProj = await client.callTool('guardrail_project', {
        action: 'initialize',
        name: 'Booking Course App',
      });
      expect(initProj.result?.isError).not.toBe(true);
      expect(initProj.result?.structuredContent).toMatchObject({ name: 'Booking Course App' });

      // A caller-supplied approval claim cannot authorize destructive reinitialization.
      const overwriteBypass = await client.callTool('guardrail_project', {
        action: 'initialize',
        name: 'Agent Replacement',
        overwrite: true,
        user_confirmed: true,
      });
      expect(overwriteBypass.result?.isError).toBe(true);
      expect(parseToolText<{ code: string }>(overwriteBypass).code).toBe('APPROVAL_REQUIRED');

      // Progressive brief saving (one question at a time)
      const draft1 = await client.callTool('guardrail_project', {
        action: 'save_brief',
        outcome: 'Students book courses easily',
      });
      expect(draft1.result?.isError).not.toBe(true);
      const draft2 = await client.callTool('guardrail_project', {
        action: 'save_brief',
        target_user: 'Course owners and students',
        problem: 'WhatsApp booking is manual and messy',
        expected_revision: parseToolText<{ revision: number }>(draft1).revision,
      });
      expect(draft2.result?.isError).not.toBe(true);

      // Stale revision conflict
      const stale = await client.callTool('guardrail_project', {
        action: 'save_brief',
        outcome: 'Stale write',
        expected_revision: 1,
      });
      expect(stale.result?.isError).toBe(true);
      expect(parseToolText<{ code: string }>(stale).code).toBe('REVISION_CONFLICT');

      // Approval guard
      const noConfirm = await client.callTool('guardrail_project', {
        action: 'approve_brief',
        user_confirmed: false,
      });
      expect(noConfirm.result?.isError).toBe(true);
      expect(parseToolText<{ code: string }>(noConfirm).code).toBe('APPROVAL_REQUIRED');
      const bypassBrief = await client.callTool('guardrail_project', {
        action: 'approve_brief',
        user_confirmed: true,
      });
      expect(bypassBrief.result?.isError).toBe(true);
      expect(parseToolText<{ code: string }>(bypassBrief).code).toBe('APPROVAL_REQUIRED');
      const compassAfterBriefAttempt = await client.callTool('guardrail_read', { target: 'compass' });
      expect(parseToolText<{ brief: { status: string } }>(compassAfterBriefAttempt).brief.status).toBe('draft');

      // Save & approve scope
      await client.callTool('guardrail_project', {
        action: 'save_scope',
        in_scope: ['Auth', 'Class list', 'Booking schedule'],
        non_goals: ['Payment gateway'],
      });
      const bypassScope = await client.callTool('guardrail_project', {
        action: 'approve_scope',
        user_confirmed: true,
      });
      expect(bypassScope.result?.isError).toBe(true);
      expect(parseToolText<{ code: string }>(bypassScope).code).toBe('APPROVAL_REQUIRED');

      // Create milestone + idempotent decision
      const milRes = await client.callTool('guardrail_plan', {
        action: 'create_milestone',
        title: 'M1 Foundation',
        outcome: 'Auth and class list work',
        idempotency_key: 'mil-1',
      });
      const milestone = parseToolText<{ id: string }>(milRes);

      const dec1 = await client.callTool('guardrail_scope_guard', {
        action: 'record_decision',
        title: 'Use JSON files',
        context: 'MVP local state',
        rationale: 'Zero native DB dependencies',
        idempotency_key: 'dec-1',
      });
      const dec1Dup = await client.callTool('guardrail_scope_guard', {
        action: 'record_decision',
        title: 'Use JSON files',
        context: 'MVP local state',
        rationale: 'Zero native DB dependencies',
        idempotency_key: 'dec-1',
      });
      expect(parseToolText<{ id: string }>(dec1Dup).id).toBe(parseToolText<{ id: string }>(dec1).id);

      const replayWithChangedPayload = await client.callTool('guardrail_scope_guard', {
        action: 'record_decision',
        title: 'Use SQLite instead',
        context: 'Changed request under a reused idempotency key',
        rationale: 'This must not replay the prior result.',
        idempotency_key: 'dec-1',
      });
      expect(replayWithChangedPayload.result?.isError).toBe(true);
      expect(parseToolText<{ code: string }>(replayWithChangedPayload).code).toBe('VALIDATION_ERROR');

      // Alignment check detects scope drift -> pending proposal -> explicit decision updates scope
      const alignRes = await client.callTool('guardrail_scope_guard', {
        action: 'check_alignment',
        request_summary: 'Add Stripe payment gateway',
        status: 'scope_change',
        rationale: 'Payment gateway is an explicit non-goal',
        impact: 'Adds PCI compliance and webhook work',
        proposed_delta: ['Stripe checkout'],
      });
      const alignBody = parseToolText<{ proposal: { id: string; status: string } }>(alignRes);
      expect(alignBody.proposal.status).toBe('pending_approval');

      const selfApprove = await client.callTool('guardrail_scope_guard', {
        action: 'decide_change',
        proposal_id: alignBody.proposal.id,
        decision: 'approved',
        user_confirmed: false,
      });
      expect(parseToolText<{ code: string }>(selfApprove).code).toBe('APPROVAL_REQUIRED');

      const bypassDecision = await client.callTool('guardrail_scope_guard', {
        action: 'decide_change',
        proposal_id: alignBody.proposal.id,
        decision: 'approved',
        user_confirmed: true,
        note: 'Caller claims user approved adding checkout',
      });
      expect(bypassDecision.result?.isError).toBe(true);
      expect(parseToolText<{ code: string }>(bypassDecision).code).toBe('APPROVAL_REQUIRED');

      const scopeRes = await client.callTool('guardrail_read', { target: 'scope' });
      const scopeAfterMcpAttempts = parseToolText<{
        status: string;
        in_scope: string[];
        pending_proposals: Array<{ id: string; status: string }>;
      }>(scopeRes);
      expect(scopeAfterMcpAttempts.status).toBe('draft');
      expect(scopeAfterMcpAttempts.in_scope).not.toContain('Stripe checkout');
      expect(scopeAfterMcpAttempts.pending_proposals).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: alignBody.proposal.id,
            status: 'pending_approval',
          }),
        ]),
      );

      // Create task, inspect context, progress through verification gate
      const taskRes = await client.callTool('guardrail_plan', {
        action: 'create_task',
        title: 'Build class booking endpoint',
        objective: 'Allow student to reserve a slot',
        milestone: milestone.id,
        acceptance_criteria: ['Booking prevents double-booking'],
        verification_plan: ['Run booking integration test'],
      });
      const task = parseToolText<{ id: string; acceptance_criteria: Array<{ id: string }> }>(taskRes);
      const criterionId = task.acceptance_criteria[0]?.id ?? '';

      const nextAction = await client.callTool('guardrail_read', {
        target: 'next_action',
        milestone_id: milestone.id,
      });
      expect(parseToolText<{ task_id: string }>(nextAction).task_id).toBe(task.id);

      await client.callTool('guardrail_plan', {
        action: 'update_task',
        task_id: task.id,
        status: 'in_progress',
        risk: 'medium',
      });
      await client.callTool('guardrail_plan', {
        action: 'update_task',
        task_id: task.id,
        status: 'review',
      });

      const unverifiedComplete = await client.callTool('guardrail_verify', {
        action: 'complete_task',
        task_id: task.id,
      });
      expect(parseToolText<{ code: string }>(unverifiedComplete).code).toBe('VERIFICATION_REQUIRED');

      await client.callTool('guardrail_plan', {
        action: 'update_criterion',
        task_id: task.id,
        criterion_id: criterionId,
        status: 'satisfied',
      });
      const agentVerRes = await client.callTool('guardrail_verify', {
        action: 'record_verification',
        task_id: task.id,
        method: 'vitest',
        result: 'passed',
        evidence: 'booking.test.ts: 4 passed (agent claim)',
      });
      expect(parseToolText<{ provenance: string }>(agentVerRes).provenance).toBe('agent_reported');

      // require_trusted rejects agent_reported_only evidence
      const rejectedTrusted = await client.callTool('guardrail_verify', {
        action: 'complete_task',
        task_id: task.id,
        require_trusted: true,
      });
      expect(parseToolText<{ code: string }>(rejectedTrusted).code).toBe('VERIFICATION_REQUIRED');

      const hostVerRes = await client.callTool('guardrail_verify', {
        action: 'record_verification',
        task_id: task.id,
        method: 'vitest',
        result: 'passed',
        provenance: 'host_observed',
        command: 'vitest run booking.test.ts',
        exit_code: 0,
        output_excerpt: '4 passed (4)',
        evidence: 'booking.test.ts: 4 passed',
      });
      expect(parseToolText<{ provenance: string; exit_code: number }>(hostVerRes)).toMatchObject({
        provenance: 'host_observed',
        exit_code: 0,
      });

      const completed = await client.callTool('guardrail_verify', {
        action: 'complete_task',
        task_id: task.id,
        require_trusted: true,
      });
      expect(parseToolText<{ status: string; verification_summary: { trust_level: string } }>(completed)).toMatchObject(
        {
          status: 'done',
          verification_summary: { trust_level: 'host_observed' },
        },
      );

      const taskCtx = await client.callTool('guardrail_read', { target: 'task_context', task_id: task.id });
      expect(
        parseToolText<{
          verifications: unknown[];
          verification_summary: { trust_level: string };
          related_decisions: unknown[];
        }>(taskCtx).verifications,
      ).toHaveLength(2);
      expect(
        parseToolText<{ verification_summary: { trust_level: string } }>(taskCtx).verification_summary.trust_level,
      ).toBe('host_observed');
      expect(parseToolText<{ related_decisions: unknown[] }>(taskCtx).related_decisions).toHaveLength(1);

      // Handoff create & retrieve by ID
      const handoffRes = await client.callTool('guardrail_handoff', {
        summary: 'Booking slice verified',
        next_action: 'Start manager dashboard task',
        checks: ['vitest booking.test.ts passed'],
      });
      const handoff = parseToolText<{ id: string }>(handoffRes);
      const fetchedHandoff = await client.callTool('guardrail_read', { target: 'handoff', session_id: handoff.id });
      expect(parseToolText<{ summary: string }>(fetchedHandoff).summary).toBe('Booking slice verified');

      // Verify Resources & Templates
      const resList = await client.request('resources/list');
      const uris = (resList.result?.resources ?? []).map((r) => r.uri);
      expect(uris).toContain('guardrail://project/compass');
      expect(uris).toContain('guardrail://project/scope');
      expect(uris).toContain(`guardrail://tasks/${task.id}`);

      const readCompass = await client.request('resources/read', { uri: 'guardrail://project/compass' });
      expect(readCompass.result?.contents?.[0]?.text).toContain('Booking Course App');

      const readTask = await client.request('resources/read', { uri: `guardrail://tasks/${task.id}` });
      expect(readTask.result?.contents?.[0]?.text).toContain('booking.test.ts: 4 passed');

      // Verify Prompts
      const promptsList = await client.request('prompts/list');
      const promptNames = (promptsList.result?.prompts ?? []).map((p) => p.name);
      expect(promptNames).toEqual(
        expect.arrayContaining(['project-kickoff', 'stay-on-track', 'verify-and-handoff', 'anti-slop-review']),
      );

      const promptGet = await client.request('prompts/get', { name: 'stay-on-track' });
      expect(promptGet.result?.messages?.[0]?.content.text).toContain('guardrail_scope_guard');

      expect(client.stderr).toContain('AgentGuardrail MCP server started on stdio.');
    } finally {
      const exitCode = await client.close();
      expect(exitCode).toBe(0);
    }
  });

  it('respects AGENT_GUARDRAIL_MCP_NO_AUTOSTART', async () => {
    const result = await new Promise<{ code: number | null; stderr: string }>((resolve, reject) => {
      const child = spawn(process.execPath, [SERVER_ENTRY], {
        env: { ...process.env, AGENT_GUARDRAIL_MCP_NO_AUTOSTART: '1' },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let stderr = '';
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, stderr }));
    });
    expect(result.code).toBe(0);
    expect(result.stderr).not.toContain('AgentGuardrail MCP server started on stdio.');
  });

  it('boots real stdio MCP sessions matching all five platform adapter configurations', async () => {
    const claudeCfg = JSON.parse(await readFile(path.join(REPO_ROOT, 'adapters/claude-code/.mcp.json'), 'utf8')) as {
      mcpServers: { 'agent-guardrail': { command: string; args: string[]; env: Record<string, string> } };
    };
    const cursorCfg = JSON.parse(await readFile(path.join(REPO_ROOT, 'adapters/cursor/mcp.json'), 'utf8')) as {
      mcpServers: { 'agent-guardrail': { command: string; args: string[]; env: Record<string, string> } };
    };
    const antigravityCfg = JSON.parse(
      await readFile(path.join(REPO_ROOT, 'adapters/antigravity/mcp_config.json'), 'utf8'),
    ) as {
      mcpServers: { 'agent-guardrail': { command: string; args: string[]; env: Record<string, string> } };
    };
    const opencodeCfg = JSON.parse(await readFile(path.join(REPO_ROOT, 'adapters/opencode/opencode.json'), 'utf8')) as {
      mcp: { servers: { 'agent-guardrail': { command: string[]; environment: Record<string, string> } } };
    };
    const codexToml = await readFile(path.join(REPO_ROOT, 'examples/platforms/codex-config.toml'), 'utf8');

    expect(codexToml).toContain('AGENT_GUARDRAIL_ROOT');

    const platformEnvs: Array<{ name: string; envKeys: string[] }> = [
      { name: 'claude-code', envKeys: Object.keys(claudeCfg.mcpServers['agent-guardrail'].env) },
      { name: 'cursor', envKeys: Object.keys(cursorCfg.mcpServers['agent-guardrail'].env) },
      { name: 'antigravity', envKeys: Object.keys(antigravityCfg.mcpServers['agent-guardrail'].env) },
      { name: 'opencode', envKeys: Object.keys(opencodeCfg.mcp.servers['agent-guardrail'].environment) },
      { name: 'codex', envKeys: ['AGENT_GUARDRAIL_ROOT'] },
    ];

    // Seed project using the first platform session and verify cross-platform handoff across all 5 configs
    for (const [index, platform] of platformEnvs.entries()) {
      expect(platform.envKeys).toContain('AGENT_GUARDRAIL_ROOT');
      const client = new StdioMcpHarness(root);
      try {
        const init = await client.request('initialize', {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: `${platform.name}-harness`, version: '1.0.0' },
        });
        expect(init.result?.serverInfo?.name).toBe('AgentGuardrail');
        await client.notify('notifications/initialized');

        if (index === 0) {
          await client.callTool('guardrail_project', { action: 'initialize', name: 'MultiHostFixture' });
          await client.callTool('guardrail_project', {
            action: 'save_brief',
            outcome: 'Cross-host alignment verification',
            target_user: 'Engineers',
            problem: 'Host switching',
          });
          const briefApproval = await client.callTool('guardrail_project', {
            action: 'approve_brief',
            user_confirmed: true,
          });
          expect(parseToolText<{ code: string }>(briefApproval).code).toBe('APPROVAL_REQUIRED');
          await client.callTool('guardrail_project', {
            action: 'save_scope',
            in_scope: ['Core CLI'],
            non_goals: ['Cloud sync'],
          });
          const scopeApproval = await client.callTool('guardrail_project', {
            action: 'approve_scope',
            user_confirmed: true,
          });
          expect(parseToolText<{ code: string }>(scopeApproval).code).toBe('APPROVAL_REQUIRED');
        }

        const compass = await client.callTool('guardrail_read', { target: 'compass' });
        expect(parseToolText<{ project: { name: string } }>(compass).project.name).toBe('MultiHostFixture');

        const drift = await client.callTool('guardrail_scope_guard', {
          action: 'check_alignment',
          request_summary: `Cloud sync from ${platform.name}`,
          status: 'scope_change',
          rationale: 'Cloud sync is explicitly out of MVP scope',
        });
        expect(parseToolText<{ proposal: { status: string } }>(drift).proposal.status).toBe('pending_approval');
      } finally {
        const exitCode = await client.close();
        expect(exitCode).toBe(0);
      }
    }
  });
});
