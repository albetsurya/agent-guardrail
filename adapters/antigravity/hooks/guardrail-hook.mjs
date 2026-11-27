#!/usr/bin/env node
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

async function readJsonSafe(filePath) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch {
    return null;
  }
}

async function readStdinSafe() {
  if (process.stdin.isTTY) return '';
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8').trim();
}

function getArgValue(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) {
    return process.argv[idx + 1];
  }
  return fallback;
}

function extractTargetPath(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const candidates = [
    payload.file_path,
    payload.path,
    payload.Path,
    payload.TargetFile,
    payload.tool_input?.file_path,
    payload.tool_input?.path,
    payload.tool_input?.Path,
    payload.input?.file_path,
    payload.input?.path,
  ];
  for (const item of candidates) {
    if (typeof item === 'string' && item.trim()) return item.trim();
  }
  return null;
}

function normalizeRel(projectRoot, targetPath) {
  const abs = path.isAbsolute(targetPath) ? path.resolve(targetPath) : path.resolve(projectRoot, targetPath);
  return path.relative(projectRoot, abs).replaceAll('\\', '/');
}

function matchesAllowedPath(relTarget, allowedPatterns) {
  return allowedPatterns.some((pattern) => {
    const clean = pattern.replace(/\/+$/, '');
    return relTarget === clean || relTarget.startsWith(`${clean}/`);
  });
}

function emitPreWriteDecision({ host, strict, denyReason }) {
  if (!denyReason) {
    if (host === 'antigravity') {
      process.stdout.write(`${JSON.stringify({ allow_tool: true })}\n`);
    }
    return;
  }

  if (strict) {
    if (host === 'antigravity') {
      process.stdout.write(`${JSON.stringify({ allow_tool: false, deny_reason: denyReason })}\n`);
      return;
    }
    process.stderr.write(`${denyReason}\n`);
    process.exitCode = 2;
    return;
  }

  process.stderr.write(`${denyReason}\n`);
  if (host === 'antigravity') {
    process.stdout.write(`${JSON.stringify({ allow_tool: true })}\n`);
  }
}

async function main() {
  const event = getArgValue('--event', 'session');
  const host = getArgValue('--host', 'antigravity');
  const root = process.env.AGENT_GUARDRAIL_ROOT ? path.resolve(process.env.AGENT_GUARDRAIL_ROOT) : process.cwd();
  const stateRoot = path.join(root, '.agentguardrail');

  const project = await readJsonSafe(path.join(stateRoot, 'project.json'));
  if (!project) {
    if (event === 'pre-write' && host === 'antigravity') {
      process.stdout.write(`${JSON.stringify({ allow_tool: true })}\n`);
    }
    return;
  }

  const config = await readJsonSafe(path.join(stateRoot, 'config.json'));
  const strict =
    process.argv.includes('--strict') ||
    process.env.AGENT_GUARDRAIL_HOOK_STRICT === '1' ||
    Boolean(config && typeof config === 'object' && config.hook_strict === true);

  const taskFiles = await readdir(path.join(stateRoot, 'tasks')).catch(() => []);
  const tasks = [];
  for (const file of taskFiles) {
    if (!file.endsWith('.json')) continue;
    const task = await readJsonSafe(path.join(stateRoot, 'tasks', file));
    if (task) tasks.push(task);
  }
  const activeTask = tasks.find((t) => t.status === 'in_progress') ?? null;

  if (event === 'session') {
    const taskLabel = activeTask ? `${activeTask.id} (${activeTask.title})` : 'none';
    const modeLabel = strict ? 'strict' : 'advisory';
    process.stdout.write(
      `[AgentGuardrail] Project "${project.name}" | Active task: ${taskLabel} | Hook: ${modeLabel}\n`,
    );
    return;
  }

  if (event === 'pre-write') {
    if (!activeTask || !Array.isArray(activeTask.allowed_paths) || activeTask.allowed_paths.length === 0) {
      emitPreWriteDecision({ host, strict, denyReason: null });
      return;
    }

    const rawStdin = await readStdinSafe();
    let payload = null;
    if (rawStdin) {
      try {
        payload = JSON.parse(rawStdin);
      } catch {
        payload = null;
      }
    }
    const targetPath = extractTargetPath(payload);
    if (!targetPath) {
      emitPreWriteDecision({ host, strict, denyReason: null });
      return;
    }

    const relTarget = normalizeRel(root, targetPath);
    if (relTarget.startsWith('.agentguardrail/') || matchesAllowedPath(relTarget, activeTask.allowed_paths)) {
      emitPreWriteDecision({ host, strict, denyReason: null });
      return;
    }

    const prefix = strict ? 'Blocked' : 'Advisory';
    emitPreWriteDecision({
      host,
      strict,
      denyReason: `[AgentGuardrail] ${prefix}: "${relTarget}" is outside ${activeTask.id} allowed_paths (${activeTask.allowed_paths.join(', ')}). Check scope or update task allowed_paths before modifying.`,
    });
    return;
  }

  if (event === 'stop' && activeTask) {
    process.stderr.write(
      `[AgentGuardrail] Reminder: ${activeTask.id} (${activeTask.title}) is still in_progress. Verify evidence or save a session handoff before ending.\n`,
    );
  }
}

void main().catch(() => {
  // Hooks remain safe when state cannot be inspected.
});
