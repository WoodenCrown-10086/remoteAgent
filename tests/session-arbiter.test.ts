import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTempDb } from './helpers';
import * as schema from '@/db/schema';

const generateTextMock = vi.hoisted(() => vi.fn());
vi.mock('ai', () => ({ generateText: generateTextMock }));
vi.mock('@/lib/deepseek', () => ({ createDeepseek: () => (model: string) => ({ model }) }));

let tmp: ReturnType<typeof makeTempDb>;
let db: typeof import('@/db/db');
let ctx: typeof import('@/agent/context');
let arbiter: typeof import('@/agent/platform/session-arbiter');

beforeAll(async () => {
  tmp = makeTempDb('session-arbiter-test');
  db = await import('@/db/db');
  await db.initDb();
  ctx = await import('@/agent/context');
  arbiter = await import('@/agent/platform/session-arbiter');
});

afterAll(() => tmp.cleanup());

beforeEach(() => {
  generateTextMock.mockReset();
});

async function makeSession(title: string) {
  const s = await db.createSession({ title });
  await db.insertMessagesBatch([
    { sessionId: s.id, role: 'user', type: 'user', content: '你好，我叫小胡', sequence: 0 },
    { sessionId: s.id, role: 'assistant', type: 'text', content: '你好小胡，有什么可以帮你？', sequence: 1 },
  ]);
  return s;
}

describe('getContextUsage（上下文用量测量）', () => {
  it('预算 15000，ratio = totalTokens/15000，计入已有消息 + 本次 prompt', async () => {
    const s = await makeSession('usage');
    const u = await ctx.getContextUsage(s.id, '再问一句');
    expect(u.budget).toBe(15000);
    expect(u.messageCount).toBe(2);
    expect(u.totalTokens).toBeGreaterThan(0);
    expect(u.totalTokens).toBeLessThan(15000);
    expect(u.ratio).toBeCloseTo(u.totalTokens / 15000, 6);
    expect(u.summaryTokens).toBe(0);
  });

  it('空 session：messageCount 0 / totalTokens 只有 prompt', async () => {
    const s = await db.createSession({ title: 'empty' });
    const u = await ctx.getContextUsage(s.id, 'hi');
    expect(u.messageCount).toBe(0);
    expect(u.summaryTokens).toBe(0);
    expect(u.totalTokens).toBeGreaterThan(0);
  });
});

describe('session-arbiter 规则层', () => {
  it('没有历史会话 → new（rule），不调 LLM', async () => {
    const d = await arbiter.decideSession({ prompt: '你好', lastSessionId: null });
    expect(d.action).toBe('new');
    expect(d.method).toBe('rule');
    expect(d.reason).toContain('还没有历史会话');
    expect(generateTextMock).not.toHaveBeenCalled();
  });

  it('显式「新会话」命令 → new（rule），不调 LLM', async () => {
    const s = await makeSession('cmd');
    for (const cmd of ['新会话', '新对话', '/new', ' 重新开始。']) {
      const d = await arbiter.decideSession({ prompt: cmd, lastSessionId: s.id, log: false });
      expect(d.action).toBe('new');
      expect(d.method).toBe('rule');
    }
    expect(generateTextMock).not.toHaveBeenCalled();
  });

  it('isNewSessionCommand：精确整句才命中', () => {
    expect(arbiter.isNewSessionCommand('新会话')).toBe(true);
    expect(arbiter.isNewSessionCommand('  /new  ')).toBe(true);
    expect(arbiter.isNewSessionCommand('新会话怎么开')).toBe(false);
    expect(arbiter.isNewSessionCommand('我们开始新的话题吧')).toBe(false);
  });

  it('空 session → continue（rule），不调 LLM', async () => {
    const s = await db.createSession({ title: 'empty2' });
    const d = await arbiter.decideSession({
      prompt: '在吗',
      lastSessionId: s.id,
      log: false,
    });
    expect(d.action).toBe('continue');
    expect(d.method).toBe('rule');
    expect(generateTextMock).not.toHaveBeenCalled();
  });
});

describe('session-arbiter LLM 分类', () => {
  it('LLM 返回 continue → 沿用（带 confidence / reason / contextUsage）', async () => {
    const s = await makeSession('llm-continue');
    generateTextMock.mockResolvedValue({
      text: '{"action":"continue","confidence":0.92,"reason":"同一话题的追问"}',
    });
    const d = await arbiter.decideSession({ prompt: '为什么？', lastSessionId: s.id, log: false });
    expect(d.action).toBe('continue');
    expect(d.method).toBe('llm');
    expect(d.confidence).toBe(0.92);
    expect(d.reason).toBe('同一话题的追问');
    expect(d.contextUsage?.budget).toBe(15000);
    expect(generateTextMock).toHaveBeenCalledTimes(1);
    // prompt 里带了「上一个会话」与「用户的新消息」
    const promptArg = generateTextMock.mock.calls[0][0].prompt as string;
    expect(promptArg).toContain('上一个会话');
    expect(promptArg).toContain('为什么？');
    expect(promptArg).toContain('上下文用量');
  });

  it('LLM 返回 new → 开新会话', async () => {
    const s = await makeSession('llm-new');
    generateTextMock.mockResolvedValue({
      text: '```json\n{"action":"new","confidence":0.8,"reason":"全新话题"}\n```',
    });
    const d = await arbiter.decideSession({ prompt: '帮我订机票', lastSessionId: s.id, log: false });
    expect(d.action).toBe('new');
    expect(d.method).toBe('llm');
  });

  it('LLM 返回非法 action / 非 JSON → null → fallback continue（上下文未满）', async () => {
    const s = await makeSession('bad-json');
    generateTextMock.mockResolvedValue({ text: '我觉得应该继续' });
    const d = await arbiter.decideSession({ prompt: '继续', lastSessionId: s.id, log: false });
    expect(d.action).toBe('continue');
    expect(d.method).toBe('fallback');
  });

  it('LLM 抛错 → fallback continue（上下文未满）', async () => {
    const s = await makeSession('llm-error');
    generateTextMock.mockRejectedValue(new Error('llm down'));
    const d = await arbiter.decideSession({ prompt: '继续', lastSessionId: s.id, log: false });
    expect(d.action).toBe('continue');
    expect(d.method).toBe('fallback');
  });

  it('上下文 ≥95% 且 LLM 不可用 → fallback new（不绝对：仅仲裁失败时用）', async () => {
    const s = await db.createSession({ title: 'near-limit' });
    await db.insertMessagesBatch([
      { sessionId: s.id, role: 'user', type: 'user', content: 'hello world '.repeat(8000), sequence: 0 },
    ]);
    const u = await ctx.getContextUsage(s.id, '继续');
    expect(u.ratio).toBeGreaterThanOrEqual(0.95);

    generateTextMock.mockRejectedValue(new Error('down'));
    const d = await arbiter.decideSession({ prompt: '继续', lastSessionId: s.id, log: false });
    expect(d.action).toBe('new');
    expect(d.method).toBe('fallback');
    expect(d.contextUsage?.ratio).toBeGreaterThanOrEqual(0.95);
  });

  it('上下文 ≥95% 但 LLM 判 continue → 仍可 continue（不绝对）', async () => {
    const s = await db.createSession({ title: 'near-limit-continue' });
    await db.insertMessagesBatch([
      { sessionId: s.id, role: 'user', type: 'user', content: 'hello world '.repeat(8000), sequence: 0 },
    ]);
    generateTextMock.mockResolvedValue({
      text: '{"action":"continue","confidence":0.7,"reason":"明显是续聊"}',
    });
    const d = await arbiter.decideSession({ prompt: '继续', lastSessionId: s.id, log: false });
    expect(d.action).toBe('continue');
    expect(d.method).toBe('llm');
  });
});

describe('session_decisions 决策日志', () => {
  it('decideSession 默认写库（action/method/reason/context 用量）', async () => {
    const s = await makeSession('log-it');
    generateTextMock.mockResolvedValue({
      text: '{"action":"continue","confidence":0.5,"reason":"继续聊"}',
    });
    await arbiter.decideSession({
      prompt: '继续',
      lastSessionId: s.id,
      openid: 'OPENID_LOG',
      messageId: 'MSG_LOG',
    });
    const rows = await db.getDb().select().from(schema.sessionDecisions);
    const hit = rows.find((r) => r.messageId === 'MSG_LOG');
    expect(hit).toBeTruthy();
    expect(hit!.action).toBe('continue');
    expect(hit!.method).toBe('llm');
    expect(hit!.openid).toBe('OPENID_LOG');
    expect(hit!.confidence).toBe('0.5');
    expect(hit!.fromSessionId).toBe(s.id);
    expect(hit!.sessionId).toBe(s.id);
    expect(hit!.contextTokens).toBeGreaterThan(0);
    expect(hit!.contextBudget).toBe(15000);
    expect(Number(hit!.contextRatio)).toBeGreaterThan(0);
  });

  it('log:false 不写库', async () => {
    const before = (await db.getDb().select().from(schema.sessionDecisions)).length;
    const s = await makeSession('log-off');
    generateTextMock.mockResolvedValue({ text: '{"action":"continue","confidence":0.5,"reason":"x"}' });
    await arbiter.decideSession({ prompt: '继续', lastSessionId: s.id, log: false });
    const after = (await db.getDb().select().from(schema.sessionDecisions)).length;
    expect(after).toBe(before);
  });
});
