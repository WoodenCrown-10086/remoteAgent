import { generateText } from 'ai';
import { createDeepseek } from '@/lib/deepseek';
import { createEmbeddingProvider } from '@/agent/memory/embedding';
import { listAgentDefs, insertRoutingDecision } from './repo';
import { runWithLlmContext } from '@/agent/llm-gate';
import type { AgentDef, RouteDecision } from './types';

/**
 * Agent Router（内核服务）：
 *   显式指定 → 规则（keywords）→ embedding → LLM 分类 → fallback
 *
 * 它不是「特权 Agent」：只做一次分类决策（结构化结果 agentId/confidence/reason），
 * 不拆任务、不跑工具循环；签名的 AgentDef 交给 AgentRuntime 去跑。
 */

const EMBEDDING_MIN_SCORE = 0.35;
const ROUTER_MODEL = process.env.ROUTER_MODEL || 'deepseek-v4-flash';

function cosine(a: number[], b: number[]): number {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

function agentText(a: AgentDef): string {
  const c = a.config || {};
  return [
    a.name,
    a.description,
    ...(c.capabilities ?? []),
    ...(c.examples ?? []),
  ]
    .filter(Boolean)
    .join('\n');
}

function ruleScore(prompt: string, a: AgentDef): number {
  let score = 0;
  const lower = prompt.toLowerCase();
  for (const k of a.config.keywords ?? []) {
    if (k && lower.includes(k.toLowerCase())) score++;
  }
  return score;
}

function buildClassifierPrompt(prompt: string, agents: AgentDef[]): string {
  const list = agents
    .map(
      (a) =>
        `- slug: ${a.slug}\n  name: ${a.name}\n  description: ${a.description}\n  capabilities: ${(a.config.capabilities ?? []).join(', ') || '-'}\n  examples: ${(a.config.examples ?? []).join(' | ') || '-'}`,
    )
    .join('\n');
  return `用户问题：
${prompt}

可选 Agent：
${list}

请选择最合适的一个入口 Agent。
只输出 JSON（不要 markdown）：{"agent":"<slug>","confidence":0.0,"reason":"一句话原因"}
如果没有合适的，返回 {"agent":"none","confidence":0,"reason":"..."}。`;
}

async function llmClassify(
  prompt: string,
  agents: AgentDef[],
  apiKey?: string,
  sessionId?: string,
): Promise<RouteDecision | null> {
  try {
    const res = await runWithLlmContext(
      { sessionId, label: 'router', priority: 'high' },
      () =>
        generateText({
          model: createDeepseek(apiKey)(ROUTER_MODEL),
          system:
            '你是请求路由器。你只根据用户问题和 Agent 列表做分类，选最合适的入口 Agent；只输出 JSON。',
          prompt: buildClassifierPrompt(prompt, agents),
          temperature: 0,
          maxRetries: 0,
        }),
    );
    const text = res.text || '';
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return null;
    const parsed = JSON.parse(m[0]) as {
      agent?: string;
      confidence?: number;
      reason?: string;
    };
    const slug = String(parsed.agent || '').trim();
    const hit = agents.find((a) => a.slug === slug);
    if (!hit) return null;
    const conf =
      typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
        ? parsed.confidence
        : undefined;
    return {
      agent: hit,
      method: 'llm',
      confidence: conf,
      reason: String(parsed.reason || '').slice(0, 300),
    };
  } catch (e: any) {
    console.error('[router] LLM 分类失败:', e?.message || e);
    return null;
  }
}

async function embeddingClassify(
  prompt: string,
  agents: AgentDef[],
): Promise<{ decision: RouteDecision | null; error?: string }> {
  try {
    const providerName = (process.env.EMBEDDING_PROVIDER || 'http') as
      | 'gemini'
      | 'openai'
      | 'http'
      | 'none';
    if (providerName === 'none') return { decision: null, error: 'EMBEDDING_PROVIDER=none' };

    const apiKey =
      providerName === 'gemini'
        ? process.env.GEMINI_API_KEY
        : process.env.EMBEDDING_API_KEY || process.env.GEMINI_API_KEY;
    const provider = createEmbeddingProvider(providerName, apiKey);
    const vecs = await provider.embed([prompt, ...agents.map(agentText)]);
    if (!vecs || vecs.length < agents.length + 1) {
      return { decision: null, error: 'embedding 返回为空' };
    }
    const promptVec = vecs[0];
    const scored = agents
      .map((a, i) => ({ a, score: cosine(promptVec, vecs[i + 1]) }))
      .sort((x, y) => y.score - x.score);
    const candidates = scored.map((s) => ({ slug: s.a.slug, score: Number(s.score.toFixed(4)) }));
    if (!scored[0] || scored[0].score < EMBEDDING_MIN_SCORE) {
      return { decision: null };
    }
    return {
      decision: {
        agent: scored[0].a,
        method: 'embedding',
        confidence: scored[0].score,
        reason: `embedding cosine=${scored[0].score.toFixed(3)}`,
        candidates,
      },
    };
  } catch (e: any) {
    return { decision: null, error: String(e?.message || e).slice(0, 300) };
  }
}

export interface RouteRequestInput {
  prompt: string;
  explicitAgent?: string;
  apiKey?: string;
  sessionId?: string;
}

export async function routeRequest(input: RouteRequestInput): Promise<RouteDecision> {
  const prompt = input.prompt || '';
  const all = await listAgentDefs();
  const agents = all.filter((a) => a.status === 'active');
  if (agents.length === 0) {
    throw new Error('没有可用的 Agent（agent_defs 为空）');
  }

  let decision: RouteDecision | null = null;
  let embeddingError: string | undefined;

  // 1) 显式指定（body.agent，调试/管理后台用）
  if (input.explicitAgent) {
    const hit = agents.find(
      (a) => a.slug === input.explicitAgent || a.id === input.explicitAgent,
    );
    if (hit) {
      decision = { agent: hit, method: 'explicit', reason: 'body.agent' };
    }
  }

  // 2) 规则：keywords 命中（并列时不武断，交给后续层）
  if (!decision) {
    const scored = agents
      .map((a) => ({ a, score: ruleScore(prompt, a) }))
      .filter((x) => x.score > 0)
      .sort((x, y) => y.score - x.score);
    if (scored.length > 0 && (scored.length === 1 || scored[0].score > scored[1].score)) {
      decision = {
        agent: scored[0].a,
        method: 'rule',
        confidence: Math.min(1, scored[0].score / (scored[0].score + 2)),
        reason: `keywords hit (${scored[0].score})`,
        candidates: scored.map((s) => ({ slug: s.a.slug, score: s.score })),
      };
    }
  }

  // 3) embedding 相似度
  if (!decision) {
    const emb = await embeddingClassify(prompt, agents);
    decision = emb.decision;
    embeddingError = emb.error;
  }

  // 4) LLM 分类（对全部 AgentCard 做结构化选择）
  if (!decision) {
    decision = await llmClassify(prompt, agents, input.apiKey, input.sessionId);
  }

  // 5) fallback：默认 coding-agent（或无则第一个）
  if (!decision) {
    const fallback = agents.find((a) => a.slug === 'coding-agent') ?? agents[0];
    decision = { agent: fallback, method: 'fallback', reason: 'router fallback' };
  }
  if (embeddingError) decision.embeddingError = embeddingError;

  // 决策落库（best-effort，不影响请求）
  try {
    await insertRoutingDecision({
      sessionId: input.sessionId,
      prompt,
      agentSlug: decision.agent.slug,
      method: decision.method,
      confidence: decision.confidence,
      reason: decision.reason,
      candidates: decision.candidates,
    });
  } catch (e: any) {
    console.error('[router] 写 routing_decisions 失败:', e?.message || e);
  }

  console.log(
    `[router] → ${decision.agent.slug} via ${decision.method}` +
      (decision.confidence !== undefined ? ` (conf=${decision.confidence.toFixed(2)})` : '') +
      (embeddingError ? ` [embedding skipped: ${embeddingError.slice(0, 80)}]` : ''),
  );

  return decision;
}
