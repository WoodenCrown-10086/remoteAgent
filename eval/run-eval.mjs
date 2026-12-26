#!/usr/bin/env node
/**
 * 评测 runner：对本地 /api/hello 发送任务（SSE），采集事件/耗时/指标。
 *
 * 用法:
 *   node eval/run-eval.mjs                # 跑 tasks.json 里所有 enabled 的任务
 *   node eval/run-eval.mjs --only T1,T2   # 只跑指定 id
 *
 * 输出:
 *   eval/runs/<id>.events.jsonl   原始 SSE 事件（含相对时间 t）
 *   eval/runs/<id>.summary.json   汇总指标
 *   eval/results.json             所有任务汇总（按 id 合并）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.EVAL_BASE_URL || 'http://localhost:3000';
const OUT_DIR = path.join(__dirname, 'runs');
const RESULTS_FILE = path.join(__dirname, 'results.json');
const TASKS_FILE = path.join(__dirname, 'tasks.json');

const only = (() => {
  const i = process.argv.indexOf('--only');
  if (i >= 0 && process.argv[i + 1]) return new Set(process.argv[i + 1].split(','));
  return null;
})();

fs.mkdirSync(OUT_DIR, { recursive: true });

function summarize(events, durationMs) {
  const byType = {};
  for (const e of events) byType[e.type] = (byType[e.type] || 0) + 1;

  const init = events.find((e) => e.type === 'init') || {};
  const agentStarts = events
    .filter((e) => e.type === 'agent_start')
    .map((e) => ({ agentId: e.agentId, agentRole: e.agentRole }));
  const agentFinishes = events
    .filter((e) => e.type === 'agent_finish')
    .map((e) => ({ agentId: e.agentId, status: e.status, error: e.error }));

  const steps = {};
  for (const e of events) {
    if (e.type === 'step_start') {
      const k = e.agentId || 'main';
      steps[k] = (steps[k] || 0) + 1;
    }
  }

  const phases = events
    .filter((e) => e.type === 'phase')
    .map((e) => ({ t: e.t, phase: e.phase, status: e.status }));

  const toolCalls = {};
  for (const e of events) {
    if (e.type === 'tool_call') toolCalls[e.toolName] = (toolCalls[e.toolName] || 0) + 1;
  }

  const finalText = events
    .filter((e) => e.type === 'text' && (!e.agentId || e.agentId === 'main'))
    .map((e) => e.content)
    .join('');

  // 结构化交付物（publish_artifact → SSE artifact 事件）
  const artifacts = events
    .filter((e) => e.type === 'artifact' && e.artifact)
    .map((e) => ({ id: e.artifact.id, kind: e.artifact.kind, title: e.artifact.title }));

  const errors = events.filter((e) => e.type === 'error').map((e) => String(e.error));
  const usage = events.filter((e) => e.type === 'done' && e.usage).map((e) => e.usage);

  return {
    durationMs,
    sessionId: init.sessionId || null,
    sandboxId: init.sandboxId || null,
    mode: init.mode || null,
    capability: init.capability || null,
    agent: init.agent || null,
    agentVersion: init.agentVersion || null,
    eventCount: events.length,
    byType,
    agentStarts,
    agentFinishes,
    distinctAgents: Array.from(new Set(agentStarts.map((a) => a.agentId))),
    agentRoles: Array.from(new Set(agentStarts.map((a) => a.agentRole))),
    steps,
    totalSteps: Object.values(steps).reduce((a, b) => a + b, 0),
    phases,
    toolCalls,
    totalToolCalls: Object.values(toolCalls).reduce((a, b) => a + b, 0),
    finalTextLength: finalText.length,
    finalText: finalText.slice(-4000),
    artifacts,
    errors,
    usage,
  };
}

function runChecks(task, s) {
  const out = [];
  for (const c of task.checks || []) {
    let pass = false;
    let detail = '';
    try {
      switch (c.type) {
        case 'finalTextIncludesAny':
          pass = c.values.some((v) => (s.finalText || '').toLowerCase().includes(String(v).toLowerCase()));
          detail = `values=${JSON.stringify(c.values)}`;
          break;
        case 'finalTextIncludesAll':
          pass = c.values.every((v) => (s.finalText || '').toLowerCase().includes(String(v).toLowerCase()));
          detail = `values=${JSON.stringify(c.values)}`;
          break;
        case 'noAgentStart':
          pass = s.agentStarts.length === 0;
          detail = `agentStarts=${s.agentStarts.length}`;
          break;
        case 'hasAgentRole':
          pass = s.agentStarts.some((a) => a.agentRole === c.role);
          detail = `role=${c.role}`;
          break;
        case 'phasePassed':
          pass = s.phases.some((p) => p.phase === c.phase && p.status === 'passed');
          detail = `phase=${c.phase}`;
          break;
        case 'noErrors':
          pass = s.errors.length === 0;
          detail = `errors=${s.errors.length}`;
          break;
        case 'durationBelow':
          pass = s.durationMs < c.ms;
          detail = `durationMs=${s.durationMs} < ${c.ms}`;
          break;
        case 'eventAtLeast':
          pass = (s.byType[c.event] || 0) >= c.count;
          detail = `${c.event} ${s.byType[c.event] || 0} >= ${c.count}`;
          break;
        case 'hasArtifactKind':
          pass = (s.artifacts || []).some((a) => a.kind === c.kind);
          detail = `kinds=${JSON.stringify((s.artifacts || []).map((a) => a.kind))}`;
          break;
        default:
          detail = `unknown check type ${c.type}`;
      }
    } catch (e) {
      detail = String(e?.message || e);
    }
    out.push({ label: c.label || c.type, pass, detail });
  }
  return out;
}

async function runTask(task) {
  const t0 = Date.now();
  const startedAt = new Date().toISOString();
  const events = [];
  let status = 'ok';
  let errText = null;
  const timeoutMs = task.timeoutMs ?? 20 * 60 * 1000;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);

  try {
    const res = await fetch(`${BASE}/api/hello`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: task.prompt, mode: task.mode || 'fast' }),
      signal: ac.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        for (const line of chunk.split('\n')) {
          if (!line.startsWith('data: ')) continue;
          try {
            const ev = JSON.parse(line.slice(6));
            events.push({ t: Date.now() - t0, ...ev });
          } catch {
            /* ignore non-JSON */
          }
        }
      }
    }
  } catch (e) {
    if (e?.name === 'AbortError') {
      status = 'timeout';
    } else {
      status = 'error';
      errText = String(e?.stack || e);
    }
  } finally {
    clearTimeout(timer);
  }

  const durationMs = Date.now() - t0;
  const s = summarize(events, durationMs);

  // 追加从 DB 拿的终态（消息数 / agents）
  try {
    if (s.sessionId) {
      const st = await fetch(`${BASE}/api/sessions/${s.sessionId}/status`).then((r) => r.json());
      s.taskStatus = st.taskStatus ?? null;
      s.phaseDb = st.phase ?? null;
      s.phaseStatusDb = st.phaseStatus ?? null;
      const ag = await fetch(`${BASE}/api/sessions/${s.sessionId}/agents`).then((r) => r.json());
      s.dbAgents = (ag.agents || []).map((a) => ({ agentId: a.agentId, agentRole: a.agentRole, status: a.status }));
      const ms = await fetch(`${BASE}/api/sessions/${s.sessionId}/messages`).then((r) => r.json());
      s.dbMessageCount = (ms.messages || []).length;
    }
  } catch {
    /* ignore */
  }

  const summary = {
    id: task.id,
    name: task.name,
    mode: task.mode || 'fast',
    status,
    error: errText,
    startedAt,
    finishedAt: new Date().toISOString(),
    ...s,
    mode: s.mode || task.mode || 'fast',
    checks: runChecks(task, s),
  };

  fs.writeFileSync(
    path.join(OUT_DIR, `${task.id}.events.jsonl`),
    events.map((e) => JSON.stringify(e)).join('\n') + '\n',
  );
  fs.writeFileSync(path.join(OUT_DIR, `${task.id}.summary.json`), JSON.stringify(summary, null, 2));

  return summary;
}

async function main() {
  const tasks = JSON.parse(fs.readFileSync(TASKS_FILE, 'utf-8'));
  const selected = tasks.filter((t) => t.enabled !== false && (!only || only.has(t.id)));

  let all = [];
  try {
    all = JSON.parse(fs.readFileSync(RESULTS_FILE, 'utf-8'));
  } catch {
    /* first run */
  }

  for (const task of selected) {
    console.log(`\n=== RUN ${task.id} (${task.mode || 'fast'}) : ${task.name}`);
    const s = await runTask(task);
    console.log(
      `--- ${task.id}: status=${s.status} durationMs=${s.durationMs} ` +
        `agents=${s.agentStarts.length} steps=${s.totalSteps} tools=${s.totalToolCalls} ` +
        `errors=${s.errors.length}`,
    );
    console.log('    phases: ' + JSON.stringify(s.phases));
    const checksStr = s.checks.map((c) => `${c.pass ? 'PASS' : 'FAIL'} ${c.label}`).join(' | ');
    console.log('    checks: ' + (checksStr || '(none)'));

    all = all.filter((x) => x.id !== task.id);
    all.push(s);
    fs.writeFileSync(RESULTS_FILE, JSON.stringify(all, null, 2));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
