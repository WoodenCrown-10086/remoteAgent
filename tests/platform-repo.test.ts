import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeTempDb } from './helpers';
import { BUILTIN_TOOLS } from '@/agent/platform/builtin-tools';

let tmp: ReturnType<typeof makeTempDb>;
let db: typeof import('@/db/db');
let repo: typeof import('@/agent/platform/repo');

beforeAll(async () => {
  tmp = makeTempDb('repo-test');
  db = await import('@/db/db');
  await db.initDb(); // 建表 + ensurePlatformSeeded
  repo = await import('@/agent/platform/repo');
});

afterAll(() => tmp.cleanup());

describe('seed 种子数据', () => {
  it('seed 了 coding-agent / data-report-agent 两个 engine Agent', async () => {
    const agents = await repo.listAgentDefs();
    const slugs = agents.map((a) => a.slug);
    expect(slugs).toContain('coding-agent');
    expect(slugs).toContain('data-report-agent');
    const coding = agents.find((a) => a.slug === 'coding-agent')!;
    expect(coding.config.engine).toBe('coding');
    expect(coding.config.keywords?.length).toBeGreaterThan(3);
    expect(coding.status).toBe('active');
  });

  it('tools = BUILTIN_TOOLS 的数量（12 个 builtin）', async () => {
    const tools = await repo.listToolDefs();
    expect(tools.length).toBe(BUILTIN_TOOLS.length);
    expect(tools.length).toBe(12);
    expect(tools.map((t) => t.id)).toContain('read_file');
    expect(tools.map((t) => t.id)).toContain('publish_artifact');
    expect(tools.find((t) => t.id === 'read_file')!.requires).toContain('sandbox');
  });

  it('skills / methodologies 有种子', async () => {
    const skills = await repo.listSkillDefs();
    const methods = await repo.listMethodologyDefs();
    expect(skills.length).toBeGreaterThanOrEqual(1);
    expect(methods.length).toBeGreaterThanOrEqual(2);
    expect(methods.map((m) => m.name)).toContain('数据报表设计规范');
  });

  it('再次 ensurePlatformSeeded 不重复插入（幂等）', async () => {
    const mod = await import('@/agent/platform/seed');
    await mod.ensurePlatformSeeded();
    const agents = await repo.listAgentDefs();
    expect(agents.filter((a) => a.slug === 'coding-agent').length).toBe(1);
    const tools = await repo.listToolDefs();
    expect(tools.length).toBe(BUILTIN_TOOLS.length);
  });
});

describe('Agent CRUD + version', () => {
  it('create → get → update（version+1）→ delete', async () => {
    const created = await repo.createAgentDef({
      slug: 'unit-agent',
      name: '单测 Agent',
      description: 'desc',
      config: { systemPrompt: 'hello', tools: ['read_file'], keywords: ['单测'] },
    });
    expect(created.version).toBe(1);
    expect(created.slug).toBe('unit-agent');
    expect(created.config.systemPrompt).toBe('hello');

    const bySlug = await repo.getAgentDefBySlug('unit-agent');
    expect(bySlug?.id).toBe(created.id);
    const byId = await repo.getAgentDef(created.id);
    expect(byId?.name).toBe('单测 Agent');

    const updated = await repo.updateAgentDef(created.id, {
      name: '单测 Agent v2',
      config: { ...created.config, systemPrompt: 'hello v2' },
    });
    expect(updated?.version).toBe(2);
    expect(updated?.name).toBe('单测 Agent v2');
    expect(updated?.config.systemPrompt).toBe('hello v2');

    const removed = await repo.deleteAgentDef(created.id);
    expect(removed).toBe(true);
    expect(await repo.getAgentDef(created.id)).toBeNull();
  });
});

describe('Skill / Methodology CRUD', () => {
  it('skill create → update → delete（version 递增）', async () => {
    const created = await repo.createSkillDef({
      name: 'unit-skill',
      description: 'd',
      body: 'b',
      triggers: 't',
    });
    expect(created.version).toBe(1);
    const updated = await repo.updateSkillDef(created.id, { body: 'b2' });
    expect(updated?.version).toBe(2);
    expect(updated?.body).toBe('b2');
    expect(await repo.deleteSkillDef(created.id)).toBe(true);
    expect(await repo.getSkillDef(created.id)).toBeNull();
  });

  it('methodology create → update → delete', async () => {
    const created = await repo.createMethodologyDef({
      name: 'unit-methodology',
      description: 'd',
      content: 'c',
    });
    expect(created.version).toBe(1);
    const updated = await repo.updateMethodologyDef(created.id, { content: 'c2' });
    expect(updated?.content).toBe('c2');
    expect(updated?.version).toBe(2);
    expect(await repo.deleteMethodologyDef(created.id)).toBe(true);
  });
});

describe('routing_decisions', () => {
  it('insert → list 最新在前', async () => {
    await repo.insertRoutingDecision({
      sessionId: 's1',
      prompt: 'first',
      agentSlug: 'coding-agent',
      method: 'rule',
      confidence: 0.5,
      reason: 'r1',
    });
    await new Promise((r) => setTimeout(r, 10)); // createdAt 为毫秒级，避免同毫秒排序不确定
    await repo.insertRoutingDecision({
      sessionId: 's2',
      prompt: 'second',
      agentSlug: 'data-report-agent',
      method: 'llm',
      confidence: 0.9,
      reason: 'r2',
    });
    const rows = await repo.listRoutingDecisions(10);
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows[0].agentSlug).toBe('data-report-agent');
    expect(rows[0].method).toBe('llm');
    expect(rows[0].confidence).toBe('0.9');
  });
});

describe('insertToolDefIfMissing 幂等', () => {
  it('已有 tool 不会重复插入', async () => {
    const before = (await repo.listToolDefs()).length;
    await repo.insertToolDefIfMissing({
      id: 'read_file',
      name: 'read_file',
      description: 'dup',
      capabilities: [],
      requires: [],
    });
    const after = (await repo.listToolDefs()).length;
    expect(after).toBe(before);
  });
});
