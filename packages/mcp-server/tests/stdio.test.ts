import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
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
      env: { ...process.env, BUILD_COMPASS_ROOT: projectRoot },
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
    const client = new StdioMcpHarness(root);
    try {
      const init = await client.request('initialize', {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'vitest-stdio', version: '0.1.0' },
      });
      expect(init.result?.serverInfo).toEqual({ name: 'AgentGuardrail', version: '0.1.0' });
      expect(init.result?.capabilities).toMatchObject({ tools: {}, resources: {}, prompts: {} });
      client.notify('notifications/initialized');

      // List all 26 tools
      const listed = await client.request('tools/list');
      const toolNames = (listed.result?.tools ?? []).map((tool) => tool.name);
      for (const expectedTool of [
        'initialize_project',
        'get_project_compass',
        'get_next_action',
        'get_task_context',
        'list_milestones',
        'list_tasks',
        'get_decisions',
        'get_session_handoff',
        'get_latest_handoff',
        'get_scope',
        'save_project_brief',
        'approve_project_brief',
        'save_project_scope',
        'approve_project_scope',
        'create_milestone',
        'create_task',
        'update_task',
        'update_task_status',
        'update_acceptance_criterion',
        'record_alignment_check',
        'propose_scope_change',
        'decide_scope_change',
        'record_decision',
        'record_verification',
        'complete_task',
        'create_session_handoff',
      ]) {
        expect(toolNames).toContain(expectedTool);
      }

      // Uninitialized call returns PROJECT_NOT_INITIALIZED
      const uninit = await client.callTool('get_project_compass');
      expect(uninit.result?.isError).toBe(true);
      expect(parseToolText<{ code: string }>(uninit).code).toBe('PROJECT_NOT_INITIALIZED');

      // Initialize project via MCP tool
      const initProj = await client.callTool('initialize_project', { name: 'Booking Course App' });
      expect(initProj.result?.isError).not.toBe(true);
      expect(initProj.result?.structuredContent).toMatchObject({ name: 'Booking Course App' });

      // Progressive brief saving (one question at a time)
      const draft1 = await client.callTool('save_project_brief', { outcome: 'Students book courses easily' });
      expect(draft1.result?.isError).not.toBe(true);
      const draft2 = await client.callTool('save_project_brief', {
        target_user: 'Course owners and students',
        problem: 'WhatsApp booking is manual and messy',
        expected_revision: parseToolText<{ revision: number }>(draft1).revision,
      });
      expect(draft2.result?.isError).not.toBe(true);

      // Stale revision conflict
      const stale = await client.callTool('save_project_brief', {
        outcome: 'Stale write',
        expected_revision: 1,
      });
      expect(stale.result?.isError).toBe(true);
      expect(parseToolText<{ code: string }>(stale).code).toBe('REVISION_CONFLICT');

      // Approval guard
      const noConfirm = await client.callTool('approve_project_brief', { user_confirmed: false });
      expect(noConfirm.result?.isError).toBe(true);
      expect(parseToolText<{ code: string }>(noConfirm).code).toBe('APPROVAL_REQUIRED');
      const approvedBrief = await client.callTool('approve_project_brief', { user_confirmed: true });
      expect(parseToolText<{ status: string }>(approvedBrief).status).toBe('approved');

      // Save & approve scope
      await client.callTool('save_project_scope', {
        in_scope: ['Auth', 'Class list', 'Booking schedule'],
        non_goals: ['Payment gateway'],
      });
      await client.callTool('approve_project_scope', { user_confirmed: true });

      // Create milestone + idempotent decision
      const milRes = await client.callTool('create_milestone', {
        title: 'M1 Foundation',
        outcome: 'Auth and class list work',
        idempotency_key: 'mil-1',
      });
      const milestone = parseToolText<{ id: string }>(milRes);

      const dec1 = await client.callTool('record_decision', {
        title: 'Use JSON files',
        context: 'MVP local state',
        rationale: 'Zero native DB dependencies',
        idempotency_key: 'dec-1',
      });
      const dec1Dup = await client.callTool('record_decision', {
        title: 'Use JSON files',
        context: 'MVP local state',
        rationale: 'Zero native DB dependencies',
        idempotency_key: 'dec-1',
      });
      expect(parseToolText<{ id: string }>(dec1Dup).id).toBe(parseToolText<{ id: string }>(dec1).id);

      // Alignment check detects scope drift -> pending proposal -> explicit decision updates scope
      const alignRes = await client.callTool('record_alignment_check', {
        request_summary: 'Add Stripe payment gateway',
        status: 'scope_change',
        rationale: 'Payment gateway is an explicit non-goal',
        impact: 'Adds PCI compliance and webhook work',
        proposed_delta: ['Stripe checkout'],
      });
      const alignBody = parseToolText<{ proposal: { id: string; status: string } }>(alignRes);
      expect(alignBody.proposal.status).toBe('pending_approval');

      const selfApprove = await client.callTool('decide_scope_change', {
        proposal_id: alignBody.proposal.id,
        decision: 'approved',
        user_confirmed: false,
      });
      expect(parseToolText<{ code: string }>(selfApprove).code).toBe('APPROVAL_REQUIRED');

      await client.callTool('decide_scope_change', {
        proposal_id: alignBody.proposal.id,
        decision: 'approved',
        user_confirmed: true,
        note: 'User approved adding checkout',
      });

      const scopeRes = await client.callTool('get_scope');
      expect(parseToolText<{ in_scope: string[] }>(scopeRes).in_scope).toContain('Stripe checkout');

      // Create task, inspect context, progress through verification gate
      const taskRes = await client.callTool('create_task', {
        title: 'Build class booking endpoint',
        objective: 'Allow student to reserve a slot',
        milestone: milestone.id,
        acceptance_criteria: ['Booking prevents double-booking'],
        verification_plan: ['Run booking integration test'],
      });
      const task = parseToolText<{ id: string; acceptance_criteria: Array<{ id: string }> }>(taskRes);
      const criterionId = task.acceptance_criteria[0]?.id ?? '';

      const nextAction = await client.callTool('get_next_action', { milestone_id: milestone.id });
      expect(parseToolText<{ task_id: string }>(nextAction).task_id).toBe(task.id);

      await client.callTool('update_task', { task_id: task.id, status: 'in_progress', risk: 'medium' });
      await client.callTool('update_task_status', { task_id: task.id, status: 'review' });

      const unverifiedComplete = await client.callTool('complete_task', { task_id: task.id });
      expect(parseToolText<{ code: string }>(unverifiedComplete).code).toBe('VERIFICATION_REQUIRED');

      await client.callTool('update_acceptance_criterion', {
        task_id: task.id,
        criterion_id: criterionId,
        status: 'satisfied',
      });
      await client.callTool('record_verification', {
        task_id: task.id,
        method: 'vitest',
        result: 'passed',
        evidence: 'booking.test.ts: 4 passed',
      });
      const completed = await client.callTool('complete_task', { task_id: task.id });
      expect(parseToolText<{ status: string }>(completed).status).toBe('done');

      const taskCtx = await client.callTool('get_task_context', { task_id: task.id });
      expect(
        parseToolText<{ verifications: unknown[]; related_decisions: unknown[] }>(taskCtx).verifications,
      ).toHaveLength(1);
      expect(parseToolText<{ related_decisions: unknown[] }>(taskCtx).related_decisions).toHaveLength(1);

      // Handoff create & retrieve by ID
      const handoffRes = await client.callTool('create_session_handoff', {
        summary: 'Booking slice verified',
        next_action: 'Start manager dashboard task',
        checks: ['vitest booking.test.ts passed'],
      });
      const handoff = parseToolText<{ id: string }>(handoffRes);
      const fetchedHandoff = await client.callTool('get_session_handoff', { session_id: handoff.id });
      expect(parseToolText<{ summary: string }>(fetchedHandoff).summary).toBe('Booking slice verified');

      // Verify Resources & Templates
      const resList = await client.request('resources/list');
      const uris = (resList.result?.resources ?? []).map((r) => r.uri);
      expect(uris).toContain('compass://project/compass');
      expect(uris).toContain('compass://project/scope');
      expect(uris).toContain(`compass://tasks/${task.id}`);

      const readCompass = await client.request('resources/read', { uri: 'compass://project/compass' });
      expect(readCompass.result?.contents?.[0]?.text).toContain('Booking Course App');

      const readTask = await client.request('resources/read', { uri: `compass://tasks/${task.id}` });
      expect(readTask.result?.contents?.[0]?.text).toContain('booking.test.ts: 4 passed');

      // Verify Prompts
      const promptsList = await client.request('prompts/list');
      const promptNames = (promptsList.result?.prompts ?? []).map((p) => p.name);
      expect(promptNames).toEqual(expect.arrayContaining(['project-kickoff', 'stay-on-track', 'verify-and-handoff']));

      const promptGet = await client.request('prompts/get', { name: 'stay-on-track' });
      expect(promptGet.result?.messages?.[0]?.content.text).toContain('record_alignment_check');

      expect(client.stderr).toContain('AgentGuardrail MCP server started on stdio.');
    } finally {
      const exitCode = await client.close();
      expect(exitCode).toBe(0);
    }
  });
});
