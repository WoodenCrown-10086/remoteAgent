import { generateText } from 'ai';
import { v4 as uuid } from 'uuid';
import { createDeepseek } from '@/lib/deepseek';
import { getDb, getSession, getSessionMessages, getSessionMessagesAfterSeq } from '@/db/db';
import * as schema from '@/db/schema';
import { getContextUsage, type ContextUsage } from '@/agent/context';
import { runWithLlmContext } from '@/agent/llm-gate';

/**
 * Session Arbiter（会话仲裁，**内核分类服务**）：
 * 判断一条「没有引用（或引用未命中）」的 QQ 消息：
 *   - continue：续用该用户最近的 session（上下文都在里面）
 *   - new     ：开一个新 session（旧 session 保留）
 *
 * 和 Router 一样，它不是「特权 Agent」：只做一次分类（结构化结果），
 * 不拆任务、不跑工具循环、不改 Agent 选择——Agent 由 Router 每轮按当前消息独立决定
 * （会话与 Agent 分离：同一个 session 下一轮可以调度到不同的 Agent）。
 *
 * 决策顺序：规则（无历史 / 显式「新会话」命令 / 空会话）
 *          → LLM 分类（带上一会话简报 + 上下文用量）→ fallback。
 * 不看空闲时间（用户可能隔很久回来续聊）。
 * 上下文用量 ≥ 95% 时只作为 LLM 的一个参考信号（「可以考虑」但不绝对），并会在回执里提示用户。
 */

export type SessionAction = 'continue' | 'new';
export type SessionDecisionMethod = 'rule' | 'llm' | 'fallback' | 'quote';

export interface SessionDecision {
  action: SessionAction;
  method: SessionDecisionMethod;
  confidence?: number;
  reason: string;
  contextUsage?: ContextUsage;
}

/** 上下文「接近上限」的提示阈值（相对 15000 token 预算） */
export const CONTEXT_NEAR_LIMIT_RATIO = 0.95;

const ARBITER_MODEL =
  process.env.SESSION_ARBITER_MODEL || process.env.ROUTER_MODEL || 'deepseek-v4-flash';

/** 用户显式要求开新会话的整句命令（精确匹配，避免误伤正常句子） */
const NEW_SESSION_COMMANDS = new Set([
  '新会话',
  '新对话',
  '开启新会话',
  '开新会话',
  '新建会话',
  '重新开始',
  '/new',
  '/reset',
  '/新会话',
  '/新对话',
]);

export function isNewSessionCommand(text: string): boolean {
  const t = (text || '')
    .trim()
    .replace(/[。.!！?？]+$/g, '')
    .trim()
    .toLowerCase();
  return NEW_SESSION_COMMANDS.has(t);
}

// ── 决策日志 ──

export interface RecordSessionDecisionInput {
  openid?: string | null;
  messageId?: string | null;
  action: SessionAction;
  method: SessionDecisionMethod;
  confidence?: number | null;
  reason?: string | null;
  fromSessionId?: string | null;
  /** 最终选中的 session（new 且还没建出来时可以是 null） */
  sessionId?: string | null;
  contextUsage?: ContextUsage | null;
}

export async function recordSessionDecision(input: RecordSessionDecisionInput): Promise<void> {
  try {
    const db = getDb();
    await db.insert(schema.sessionDecisions).values({
      id: uuid(),
      openid: input.openid ?? null,
      messageId: input.messageId ?? null,
      action: input.action,
      method: input.method,
      confidence:
        typeof input.confidence === 'number' && Number.isFinite(input.confidence)
          ? String(input.confidence)
          : null,
      reason: (input.reason || '').slice(0, 500) || null,
      fromSessionId: input.fromSessionId ?? null,
      sessionId: input.sessionId ?? null,
      contextTokens: input.contextUsage?.totalTokens ?? null,
      contextBudget: input.contextUsage?.budget ?? null,
      contextRatio: input.contextUsage ? input.contextUsage.ratio.toFixed(4) : null,
      createdAt: new Date().toISOString(),
    });
  } catch (e: any) {
    console.error('[session-arbiter] 写决策日志失败:', e?.message || e);
  }
}

// ── 会话简报（给仲裁 LLM 看）──

interface SessionBriefing {
  title: string;
  summary: string | null;
  recent: Array<{ role: 'user' | 'assistant'; content: string }>;
}

async function loadBriefing(sessionId: string): Promise<SessionBriefing> {
  const session = await getSession(sessionId);
  const summary = session?.summary ?? null;
  const summarySeq = session?.summarySeq ?? -1;
  const msgs =
    summarySeq >= 0
      ? await getSessionMessagesAfterSeq(sessionId, summarySeq)
      : (await getSessionMessages(sessionId)).messages;

  // 只看「用户说的话」和「助手最终文本」（tool_call 等内部事件不看）
  const recent = msgs
    .filter((m) => (m.type === 'user' || m.type === 'text') && m.content)
    .slice(-6)
    .map((m) => ({
      role: (m.type === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
      content: (m.content || '').replace(/\s+/g, ' ').slice(0, 400),
    }));

  return { title: session?.title || '', summary, recent };
}

// ── LLM 分类 ──

function buildArbiterPrompt(
  prompt: string,
  briefing: SessionBriefing,
  usage?: ContextUsage,
): string {
  const usageLine = usage
    ? `${usage.totalTokens} tokens / 预算 ${usage.budget}（${(usage.ratio * 100).toFixed(0)}%）`
    : '未知';
  const recentText =
    briefing.recent
      .map((m) => `${m.role === 'user' ? '用户' : '助手'}: ${m.content}`)
      .join('\n') || '（暂无相关消息）';

  return `【上一个会话（可延续的候选）】
标题：${briefing.title || '（无）'}
上下文用量：${usageLine}
摘要：${(briefing.summary || '（无）').slice(0, 800)}
最近对话：
${recentText}

【用户的新消息】
${prompt}

请判断这条新消息应该：
- "continue"：沿用上一个会话的上下文继续聊（追问、延续、补充同一个任务/话题，或只是「好的」「继续」「为什么」这类回应）
- "new"：开启一个新会话（明显是全新的、与上一个会话无关的话题/任务）

注意：
- 不要因为间隔时间久就判 new（用户可能隔几天/几个月回来继续原来的话题）。
- 上下文用量 ≥ 95% 时可以把 new 作为参考（上下文快满），但并不绝对：若明显是续聊，仍可选 continue。
- 只输出 JSON（不要 markdown）：{"action":"continue"或"new","confidence":0.0,"reason":"一句话原因"}`;
}

async function llmClassify(
  prompt: string,
  sessionId: string,
  usage?: ContextUsage,
  apiKey?: string,
): Promise<SessionDecision | null> {
  try {
    const briefing = await loadBriefing(sessionId);
    const res = await runWithLlmContext(
      { sessionId, label: 'session-arbiter', priority: 'high' },
      () =>
        generateText({
          model: createDeepseek(apiKey)(ARBITER_MODEL),
          system:
            '你是会话仲裁器（Session Arbiter）：只判断用户新消息应延续上一个会话的上下文，还是开启新会话；只输出 JSON。',
          prompt: buildArbiterPrompt(prompt, briefing, usage),
          temperature: 0,
          maxRetries: 0,
        }),
    );
    const text = res.text || '';
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return null;
    const parsed = JSON.parse(m[0]) as {
      action?: string;
      confidence?: number;
      reason?: string;
    };
    const action = parsed.action === 'new' || parsed.action === 'continue' ? parsed.action : null;
    if (!action) return null;
    return {
      action,
      method: 'llm',
      confidence:
        typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
          ? parsed.confidence
          : undefined,
      reason: String(parsed.reason || '').slice(0, 300),
    };
  } catch (e: any) {
    console.error('[session-arbiter] LLM 分类失败:', e?.message || e);
    return null;
  }
}

// ── 主入口 ──

export interface DecideSessionInput {
  prompt: string;
  lastSessionId?: string | null;
  openid?: string;
  messageId?: string;
  apiKey?: string;
  /** 是否写 session_decisions 日志（默认 true；测试可关） */
  log?: boolean;
}

export async function decideSession(input: DecideSessionInput): Promise<SessionDecision> {
  const prompt = (input.prompt || '').trim();
  const last = input.lastSessionId || null;

  const finish = async (d: SessionDecision): Promise<SessionDecision> => {
    if (input.log !== false) {
      await recordSessionDecision({
        openid: input.openid ?? null,
        messageId: input.messageId ?? null,
        action: d.action,
        method: d.method,
        confidence: d.confidence ?? null,
        reason: d.reason,
        fromSessionId: last,
        sessionId: d.action === 'continue' ? last : null,
        contextUsage: d.contextUsage ?? null,
      });
    }
    return d;
  };

  // 1) 没有任何历史会话 → 新会话
  if (!last) {
    return finish({ action: 'new', method: 'rule', reason: '该用户还没有历史会话' });
  }

  // 2) 显式「新会话」命令 → 新会话
  if (isNewSessionCommand(prompt)) {
    return finish({ action: 'new', method: 'rule', reason: '用户显式要求开启新会话' });
  }

  // 3) 上下文用量（只测量，不压缩；预算 15000 tokens）
  let usage: ContextUsage | undefined;
  try {
    usage = await getContextUsage(last, prompt);
  } catch (e: any) {
    console.error('[session-arbiter] 读取上下文用量失败:', e?.message || e);
  }

  // 4) 上一个会话是空的 → 直接续用（不必问 LLM）
  if (usage && usage.messageCount === 0 && usage.summaryTokens === 0) {
    return finish({
      action: 'continue',
      method: 'rule',
      reason: '上一个会话还没有内容，直接续用',
      contextUsage: usage,
    });
  }

  // 5) LLM 分类（内核分类服务；只输出结构化 action/confidence/reason）
  const llm = await llmClassify(prompt, last, usage, input.apiKey);
  if (llm) return finish({ ...llm, contextUsage: usage });

  // 6) fallback：LLM 不可用
  if (usage && usage.ratio >= CONTEXT_NEAR_LIMIT_RATIO) {
    return finish({
      action: 'new',
      method: 'fallback',
      reason: '仲裁不可用，且上下文已接近上限（≥95%）',
      contextUsage: usage,
    });
  }
  return finish({
    action: 'continue',
    method: 'fallback',
    reason: '仲裁不可用，默认续用最近会话',
    contextUsage: usage,
  });
}
