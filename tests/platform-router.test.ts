import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTempDb } from './helpers';

const generateTextMock = vi.hoisted(() => vi.fn());

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>();
  return { ...actual, generateText: generateTextMock };
});

vi.mock('@/lib/deepseek', () => ({
  createDeepseek: () => (modelId: string) => ({ __mockModel: modelId }),
}));

let tmp: ReturnType<typeof makeTempDb>;
let db: typeof import('@/db/db');
let repo: typeof import('@/agent/platform/repo');
let router: typeof import('@/agent/platform/router');

beforeAll(async () => {
  tmp = makeTempDb('router-test');
  process.env.EMBEDDING_PROVIDER = 'none'; // 测试环境不联网 → embedding 层返回 error，自动降级
  db = await import('@/db/db');
  await db.initDb();
  repo = await import('@/agent/platform/repo');
  router = await import('@/agent/platform/router');
  await repo.createAgentDef({
    slug: 'translator-agent',
    name: '翻译 Agent',
    description: '把文本翻译成指定语言',
    config: { systemPrompt: '翻译', keywords: [], examples: ['把这段话翻译成英文'] },
  });
});

afterAll(() => tmp.cleanup());

beforeEach(() => {
  generateTextMock.mockReset();
});

describe('Router：规则层', () => {
  it('Coding 关键词命中（大小写不敏感）→ method=rule → coding-agent', async () => {
    const d = await router.routeRequest({ prompt: '帮我修复这个 React 页面的 bug' });
    expect(d.method).toBe('rule');
    expect(d.agent.slug).toBe('coding-agent');
    expect(d.reason).toContain('keywords hit');
    expect(generateTextMock).not.toHaveBeenCalled(); // rule 命中后不再调 LLM
  });

  it('数据整理关键词命中 → method=rule → data-report-agent', async () => {
    const d = await router.routeRequest({ prompt: '请帮我收集并整理一份对比表格' });
    expect(d.method).toBe('rule');
    expect(d.agent.slug).toBe('data-report-agent');
  });
});

describe('Router：explicit 优先', () => {
  it('显式 body.agent 直接选中，不走 rule / llm', async () => {
    const d = await router.routeRequest({
      prompt: '帮我修复这个页面的 bug',
      explicitAgent: 'data-report-agent',
    });
    expect(d.method).toBe('explicit');
    expect(d.agent.slug).toBe('data-report-agent');
    expect(generateTextMock).not.toHaveBeenCalled();
  });
});

describe('Router：embedding 不可用 → 降级 LLM 分类', () => {
  it('无关键词命中 → 调 generateText → 选中 Agent（method=llm）', async () => {
    generateTextMock.mockResolvedValueOnce({
      text: '```json\n{"agent":"translator-agent","confidence":0.93,"reason":"翻译请求"}\n```',
    });
    const d = await router.routeRequest({ prompt: '请把下面这句话翻成英文：今天天气不错' });
    expect(d.method).toBe('llm');
    expect(d.agent.slug).toBe('translator-agent');
    expect(d.confidence).toBe(0.93);
    expect(d.reason).toBe('翻译请求');
    expect(d.embeddingError).toContain('EMBEDDING_PROVIDER=none');

    // LLM 分类的 prompt 里应带上 AgentCard 信息
    const callArg = generateTextMock.mock.calls[0][0] as any;
    expect(callArg.prompt).toContain('translator-agent');
    expect(callArg.prompt).toContain('翻译 Agent');
  });

  it('LLM 返回未知 slug → fallback → coding-agent（method=fallback）', async () => {
    generateTextMock.mockResolvedValueOnce({ text: '{"agent":"ghost-agent","confidence":0.5}' });
    const d = await router.routeRequest({ prompt: '请把下面这句话翻成英文：今天天气不错' });
    expect(d.method).toBe('fallback');
    expect(d.agent.slug).toBe('coding-agent');
  });

  it('LLM 抛错 → fallback（不抛异常）', async () => {
    generateTextMock.mockRejectedValueOnce(new Error('llm down'));
    const d = await router.routeRequest({ prompt: '请把下面这句话翻成英文：今天天气不错' });
    expect(d.method).toBe('fallback');
    expect(d.agent.slug).toBe('coding-agent');
  });

  it('LLM 返回非 JSON → fallback', async () => {
    generateTextMock.mockResolvedValueOnce({ text: '我不知道该选哪个' });
    const d = await router.routeRequest({ prompt: '请把下面这句话翻成英文：今天天气不错' });
    expect(d.method).toBe('fallback');
  });
});

describe('Router：决策落库', () => {
  it('每次 routeRequest 都写 routing_decisions', async () => {
    const rows = await repo.listRoutingDecisions(50);
    expect(rows.length).toBeGreaterThanOrEqual(7);
    const methods = new Set(rows.map((r) => r.method));
    expect(methods.has('rule')).toBe(true);
    expect(methods.has('llm')).toBe(true);
    expect(methods.has('explicit')).toBe(true);
    expect(methods.has('fallback')).toBe(true);
    expect(rows[0].agentSlug).toBeTruthy();
  });
});
