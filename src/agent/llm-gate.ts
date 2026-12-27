import { AsyncLocalStorage } from 'node:async_hooks';
import type { LanguageModelMiddleware } from 'ai';

/**
 * LlmGate —— 统一的 LLM 调用调度层（内核服务）。
 *
 * 目的：多用户 / 多子 Agent 并发时保护自己（进程内并发闸门 + 公平队列 + 重试/冷却），
 * 而不是把 5 个 key 分给 5 个 Agent。
 *
 * - 租约粒度：**每次真实的模型 HTTP 请求**。通过 AI SDK 的 wrapLanguageModel middleware
 *   在 doGenerate / doStream 时 acquire，在流结束/报错/取消时 release。
 *   ⚠️ 不能在整个 streamText 外层持租约：AI SDK 的 streamText 一次调用会跑多个 step
 *   （含工具执行、子 Agent，可能几分钟），真正占 DeepSeek 并发的是每一步的 HTTP 请求。
 * - 队列：FIFO + 基础优先级 + 老化（等得越久越优先，防饿死）+ per-session 上限 +
 *   低优先级预留槽。
 * - 排队超时抛 LlmQueueTimeoutError；AbortSignal 可取消排队。
 * - 429 → 全局 cooldown（同账号所有 key 共享额度）；连续失败 → 熔断（打开一段时间）。
 * - 调用上下文通过 AsyncLocalStorage 传递（sessionId / label / priority）。
 *
 * 多实例：本实现是进程内状态。将来换 Redis 实现或 LiteLLM/GPT-Load 网关，接口不变。
 */

export type LlmPriority = 'low' | 'normal' | 'high';

export interface LlmCallContext {
  /** 用于 per-session 公平（同一个用户会话的 main + subagents 共享） */
  sessionId?: string;
  /** 日志用：main / coder / router / arbiter / summarize … */
  label?: string;
  priority?: LlmPriority;
}

export interface LlmGateOptions {
  maxConcurrency?: number;
  sessionMaxConcurrency?: number;
  queueTimeoutMs?: number;
  leaseTtlMs?: number;
  agingMs?: number;
  lowReservedSlots?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  rateLimitCooldownMs?: number;
  circuitFailureThreshold?: number;
  circuitOpenMs?: number;
}

export interface LlmGateConfig {
  maxConcurrency: number;
  sessionMaxConcurrency: number;
  queueTimeoutMs: number;
  leaseTtlMs: number;
  agingMs: number;
  lowReservedSlots: number;
  maxRetries: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
  rateLimitCooldownMs: number;
  circuitFailureThreshold: number;
  circuitOpenMs: number;
}

export interface LlmLease {
  id: string;
  sessionId?: string;
  label?: string;
  priority: LlmPriority;
  acquiredAt: number;
  waitedMs: number;
  /** 幂等 */
  release(): void;
}

export interface LlmGateStats {
  config: LlmGateConfig;
  inflight: number;
  queueLength: number;
  cooldownRemainingMs: number;
  circuitOpenRemainingMs: number;
  counters: {
    granted: number;
    released: number;
    queueTimeouts: number;
    aborted: number;
    leaseTtlReclaimed: number;
    retries: number;
    rateLimitErrors: number;
  };
  waitMs: { count: number; p50: number; p95: number; max: number };
  inflightList: Array<{
    id: string;
    sessionId?: string;
    label?: string;
    priority: LlmPriority;
    acquiredAt: number;
    waitedMs: number;
  }>;
}

export class LlmQueueTimeoutError extends Error {
  readonly code = 'LLM_QUEUE_TIMEOUT';
  constructor(message: string) {
    super(message);
    this.name = 'LlmQueueTimeoutError';
  }
}

function envInt(name: string, fallback: number): number {
  const v = process.env[name];
  if (!v) return fallback;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export function resolveLlmGateOptions(opts: LlmGateOptions = {}): LlmGateConfig {
  return {
    maxConcurrency: Math.max(1, opts.maxConcurrency ?? envInt('LLM_MAX_CONCURRENCY', 8)),
    sessionMaxConcurrency: Math.max(
      1,
      opts.sessionMaxConcurrency ?? envInt('LLM_SESSION_MAX_CONCURRENCY', 4),
    ),
    queueTimeoutMs: Math.max(1, opts.queueTimeoutMs ?? envInt('LLM_QUEUE_TIMEOUT_MS', 120_000)),
    leaseTtlMs: Math.max(1, opts.leaseTtlMs ?? envInt('LLM_LEASE_TTL_MS', 900_000)),
    agingMs: Math.max(1, opts.agingMs ?? envInt('LLM_AGING_MS', 30_000)),
    lowReservedSlots: Math.max(0, opts.lowReservedSlots ?? envInt('LLM_LOW_RESERVED_SLOTS', 2)),
    maxRetries: Math.max(0, opts.maxRetries ?? envInt('LLM_RETRY_MAX', 2)),
    baseBackoffMs: Math.max(1, opts.baseBackoffMs ?? envInt('LLM_RETRY_BASE_MS', 1000)),
    maxBackoffMs: Math.max(1, opts.maxBackoffMs ?? envInt('LLM_RETRY_MAX_DELAY_MS', 30_000)),
    rateLimitCooldownMs: Math.max(
      1,
      opts.rateLimitCooldownMs ?? envInt('LLM_429_COOLDOWN_MS', 30_000),
    ),
    circuitFailureThreshold: Math.max(
      1,
      opts.circuitFailureThreshold ?? envInt('LLM_CIRCUIT_FAILURES', 5),
    ),
    circuitOpenMs: Math.max(1, opts.circuitOpenMs ?? envInt('LLM_CIRCUIT_OPEN_MS', 30_000)),
  };
}

// ── 错误分类（AI SDK APICallError 有 statusCode / isRetryable / responseHeaders）──

export function statusCodeOfLlmError(err: any): number | undefined {
  const s = err?.statusCode ?? err?.response?.status ?? err?.status;
  return typeof s === 'number' ? s : undefined;
}

export function isRetryableLlmError(err: any): boolean {
  if (!err) return false;
  // 排队超时/中止不是 provider 错误，不重试
  if (err instanceof LlmQueueTimeoutError || err?.name === 'AbortError' || err?.code === 'ABORT_ERR') {
    return false;
  }
  const status = statusCodeOfLlmError(err);
  if (status !== undefined) {
    if (status === 429 || status === 408 || status === 409) return true;
    if (status >= 500 && status <= 599) return true;
    return err?.isRetryable === true;
  }
  const code = err?.code;
  if (
    code &&
    ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN', 'UND_ERR_SOCKET'].includes(
      String(code),
    )
  ) {
    return true;
  }
  if (err?.isRetryable === true) return true;
  if (err?.name === 'TypeError' && /fetch failed/i.test(String(err?.message || ''))) return true;
  return false;
}

export function retryAfterMsOfLlmError(err: any): number | undefined {
  try {
    const headers = err?.responseHeaders;
    if (!headers) return undefined;
    let raw: string | undefined;
    if (typeof headers.get === 'function') raw = headers.get('retry-after') ?? undefined;
    else raw = headers['retry-after'] ?? headers['Retry-After'];
    if (!raw) return undefined;
    const n = Number(raw);
    if (Number.isFinite(n)) return Math.max(0, n * 1000);
    const t = Date.parse(String(raw));
    if (Number.isFinite(t)) return Math.max(0, t - Date.now());
  } catch {
    /* ignore */
  }
  return undefined;
}

export interface LlmGate {
  config: Readonly<LlmGateConfig>;
  acquire(ctx?: LlmCallContext, signal?: AbortSignal): Promise<LlmLease>;
  release(lease: LlmLease): void;
  /** provider 报错时调用：429 → cooldown；连续失败 → 熔断 */
  noteProviderError(err: unknown): void;
  noteSuccess(): void;
  /** 记一次重试（统计用） */
  noteRetry(): void;
  stats(): LlmGateStats;
  /** 测试用：重置所有状态 */
  reset(): void;
}

interface Waiter {
  seq: number;
  ctx: LlmCallContext;
  priority: LlmPriority;
  enqueuedAt: number;
  done: boolean;
  resolve: (lease: LlmLease) => void;
  reject: (err: unknown) => void;
  timer: ReturnType<typeof setTimeout> | null;
  cleanup?: () => void;
}

interface LeaseInternal extends LlmLease {
  released: boolean;
  __timer: ReturnType<typeof setTimeout> | null;
}

const PRIORITY_VALUE: Record<LlmPriority, number> = { low: 0, normal: 1, high: 2 };

function abortError(): Error {
  const e = new Error('LLM 调用已取消');
  e.name = 'AbortError';
  return e;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    (t as any)?.unref?.();
  });
}

// ── AsyncLocalStorage：当前 LLM 调用上下文 ──

const llmContextStore = new AsyncLocalStorage<LlmCallContext>();

export function runWithLlmContext<T>(ctx: LlmCallContext, fn: () => T): T {
  return llmContextStore.run(ctx, fn);
}

export function currentLlmContext(): LlmCallContext {
  return llmContextStore.getStore() ?? {};
}

// ── LlmGate 实现 ──

export function createLlmGate(opts: LlmGateOptions = {}): LlmGate {
  const config: LlmGateConfig = resolveLlmGateOptions(opts);

  let inflight = new Map<string, LeaseInternal>();
  let waiters: Waiter[] = [];
  let seq = 0;
  let leaseSeq = 0;
  let cooldownUntil = 0;
  let circuitOpenUntil = 0;
  let consecutiveFailures = 0;
  let pumpTimer: ReturnType<typeof setTimeout> | null = null;
  const waitSamples: number[] = [];
  const counters = {
    granted: 0,
    released: 0,
    queueTimeouts: 0,
    aborted: 0,
    leaseTtlReclaimed: 0,
    retries: 0,
    rateLimitErrors: 0,
  };

  const now = () => Date.now();

  function normalizeCtx(ctx: LlmCallContext = {}): LlmCallContext {
    return {
      sessionId: ctx.sessionId,
      label: ctx.label,
      priority: ctx.priority ?? 'normal',
    };
  }

  function activeForSession(sessionId: string): number {
    let n = 0;
    for (const l of inflight.values()) if (l.sessionId === sessionId) n++;
    return n;
  }

  function canGrant(priority: LlmPriority, sessionId?: string): boolean {
    const t = now();
    if (cooldownUntil > t || circuitOpenUntil > t) return false;
    if (inflight.size >= config.maxConcurrency) return false;
    if (sessionId && activeForSession(sessionId) >= config.sessionMaxConcurrency) return false;
    if (priority === 'low' && inflight.size >= config.maxConcurrency - config.lowReservedSlots) {
      return false;
    }
    return true;
  }

  function clearPumpTimer() {
    if (pumpTimer) {
      clearTimeout(pumpTimer);
      pumpTimer = null;
    }
  }

  function schedulePumpUntil(due: number) {
    if (pumpTimer) return;
    const delay = Math.max(1, due - now() + 5);
    pumpTimer = setTimeout(() => {
      pumpTimer = null;
      pump();
    }, delay);
    (pumpTimer as any)?.unref?.();
  }

  function makeLease(ctx: LlmCallContext, waitedMs: number): LeaseInternal {
    const id = `ll-${++leaseSeq}`;
    const priority = ctx.priority ?? 'normal';
    const lease: LeaseInternal = {
      id,
      sessionId: ctx.sessionId,
      label: ctx.label,
      priority,
      acquiredAt: now(),
      waitedMs,
      released: false,
      __timer: null,
      release() {
        release(lease);
      },
    };
    inflight.set(id, lease);
    counters.granted++;
    waitSamples.push(waitedMs);
    if (waitSamples.length > 500) waitSamples.shift();

    lease.__timer = setTimeout(() => {
      if (lease.released) return;
      counters.leaseTtlReclaimed++;
      console.warn(
        `[llm-gate] 租约 TTL 超时强制回收 id=${id} label=${ctx.label || '-'} session=${ctx.sessionId?.slice(0, 8) || '-'}（可能忘记 release / 流未消费）`,
      );
      release(lease);
    }, config.leaseTtlMs);
    (lease.__timer as any)?.unref?.();
    return lease;
  }

  function release(lease: LlmLease | LeaseInternal) {
    const rec = inflight.get(lease.id) as LeaseInternal | undefined;
    if (!rec) return; // 幂等
    if (rec.released) return;
    rec.released = true;
    if (rec.__timer) {
      clearTimeout(rec.__timer);
      rec.__timer = null;
    }
    inflight.delete(rec.id);
    counters.released++;
    pump();
  }

  function pickNext(): Waiter | undefined {
    const t = now();
    let best: Waiter | undefined;
    let bestScore = -Infinity;
    for (const w of waiters) {
      if (w.done) continue;
      if (w.ctx.sessionId && activeForSession(w.ctx.sessionId) >= config.sessionMaxConcurrency) {
        continue;
      }
      if (
        w.priority === 'low' &&
        inflight.size >= config.maxConcurrency - config.lowReservedSlots
      ) {
        continue;
      }
      // 老化：等得越久越优先
      const score =
        PRIORITY_VALUE[w.priority] + Math.min((t - w.enqueuedAt) / config.agingMs, 4);
      if (score > bestScore || (score === bestScore && best && w.seq < best.seq)) {
        best = w;
        bestScore = score;
      }
    }
    return best;
  }

  function pump() {
    clearPumpTimer();
    const due = Math.max(cooldownUntil, circuitOpenUntil);
    if (due > now()) {
      if (waiters.some((w) => !w.done)) schedulePumpUntil(due);
      return;
    }
    while (inflight.size < config.maxConcurrency) {
      const w = pickNext();
      if (!w) break;
      w.done = true;
      if (w.timer) {
        clearTimeout(w.timer);
        w.timer = null;
      }
      w.cleanup?.();
      waiters = waiters.filter((x) => x !== w);
      const lease = makeLease(w.ctx, now() - w.enqueuedAt);
      w.resolve(lease);
    }
  }

  function enqueue(ctx: LlmCallContext, priority: LlmPriority, signal?: AbortSignal): Promise<LlmLease> {
    return new Promise<LlmLease>((resolve, reject) => {
      const w: Waiter = {
        seq: ++seq,
        ctx: { ...ctx, priority },
        priority,
        enqueuedAt: now(),
        done: false,
        resolve,
        reject,
        timer: null,
        cleanup: undefined,
      };

      w.timer = setTimeout(() => {
        if (w.done) return;
        w.done = true;
        waiters = waiters.filter((x) => x !== w);
        w.cleanup?.();
        counters.queueTimeouts++;
        reject(
          new LlmQueueTimeoutError(
            `LLM 调用排队超时：等待 ${config.queueTimeoutMs}ms 仍无空闲槽位（label=${ctx.label || '-'}）`,
          ),
        );
      }, config.queueTimeoutMs);
      (w.timer as any)?.unref?.();

      if (signal) {
        const onAbort = () => {
          if (w.done) return;
          w.done = true;
          if (w.timer) clearTimeout(w.timer);
          waiters = waiters.filter((x) => x !== w);
          counters.aborted++;
          reject(abortError());
        };
        signal.addEventListener('abort', onAbort, { once: true });
        w.cleanup = () => signal.removeEventListener('abort', onAbort);
      }

      waiters.push(w);
      pump();
    });
  }

  async function acquire(ctxArg: LlmCallContext = {}, signal?: AbortSignal): Promise<LlmLease> {
    if (signal?.aborted) throw abortError();
    const ctx = normalizeCtx(ctxArg);
    const priority = ctx.priority ?? 'normal';
    const queued = waiters.some((w) => !w.done);
    if (!queued && canGrant(priority, ctx.sessionId)) {
      return makeLease(ctx, 0);
    }
    return enqueue(ctx, priority, signal);
  }

  function noteProviderError(err: unknown): void {
    const status = statusCodeOfLlmError(err);
    if (status === 429) {
      counters.rateLimitErrors++;
      const delay = retryAfterMsOfLlmError(err) ?? config.rateLimitCooldownMs;
      cooldownUntil = Math.max(cooldownUntil, now() + delay);
      console.warn(`[llm-gate] 429 → 全局冷却 ${Math.round(delay / 100) / 10}s`);
    }
    if (isRetryableLlmError(err)) {
      consecutiveFailures++;
      if (consecutiveFailures >= config.circuitFailureThreshold) {
        circuitOpenUntil = now() + config.circuitOpenMs;
        consecutiveFailures = 0;
        console.warn(`[llm-gate] 连续失败 → 熔断 ${config.circuitOpenMs}ms`);
      }
    }
    if (waiters.some((w) => !w.done)) {
      const due = Math.max(cooldownUntil, circuitOpenUntil);
      if (due > now()) schedulePumpUntil(due);
    }
  }

  function noteSuccess(): void {
    consecutiveFailures = 0;
  }

  function noteRetry(): void {
    counters.retries++;
  }

  function percentile(sorted: number[], p: number): number {
    if (sorted.length === 0) return 0;
    const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
    return Math.round(sorted[idx]);
  }

  function stats(): LlmGateStats {
    const sorted = [...waitSamples].sort((a, b) => a - b);
    return {
      config: { ...config },
      inflight: inflight.size,
      queueLength: waiters.filter((w) => !w.done).length,
      cooldownRemainingMs: Math.max(0, cooldownUntil - now()),
      circuitOpenRemainingMs: Math.max(0, circuitOpenUntil - now()),
      counters: { ...counters },
      waitMs: {
        count: sorted.length,
        p50: percentile(sorted, 0.5),
        p95: percentile(sorted, 0.95),
        max: sorted.length ? Math.round(sorted[sorted.length - 1]) : 0,
      },
      inflightList: [...inflight.values()].map((l) => ({
        id: l.id,
        sessionId: l.sessionId,
        label: l.label,
        priority: l.priority,
        acquiredAt: l.acquiredAt,
        waitedMs: l.waitedMs,
      })),
    };
  }

  function reset(): void {
    clearPumpTimer();
    for (const l of inflight.values()) {
      if (l.__timer) clearTimeout(l.__timer);
      l.released = true;
    }
    inflight = new Map();
    for (const w of waiters) {
      if (w.timer) clearTimeout(w.timer);
      w.cleanup?.();
      w.done = true;
    }
    waiters = [];
    cooldownUntil = 0;
    circuitOpenUntil = 0;
    consecutiveFailures = 0;
    waitSamples.length = 0;
    Object.assign(counters, {
      granted: 0,
      released: 0,
      queueTimeouts: 0,
      aborted: 0,
      leaseTtlReclaimed: 0,
      retries: 0,
      rateLimitErrors: 0,
    });
  }

  return {
    config: Object.freeze({ ...config }),
    acquire,
    release,
    noteProviderError,
    noteSuccess,
    noteRetry,
    stats,
    reset,
  };
}

// ── 进程级单例 ──

export const llmGate: LlmGate = createLlmGate();

// ── 重试 ──

export function backoffDelayMs(err: unknown, attempt: number, cfg: Pick<LlmGateConfig, 'baseBackoffMs' | 'maxBackoffMs'>): number {
  const retryAfter = retryAfterMsOfLlmError(err);
  if (retryAfter !== undefined) return Math.min(retryAfter, cfg.maxBackoffMs);
  const exp = Math.min(cfg.maxBackoffMs, cfg.baseBackoffMs * Math.pow(2, attempt));
  const jitter = Math.random() * 0.2 * exp;
  return Math.round(exp + jitter);
}

export interface ExecuteWithLlmLeaseOptions {
  signal?: AbortSignal;
  /** 一次 attempt 结束后（成功）调用；用于测试/统计 */
  onAttempt?: (attempt: number, lease: LlmLease) => void;
}

/**
 * 执行一次「占用一个 LLM 槽位」的异步操作（doGenerate / doStream 的真实请求）。
 * 内含排队 + 重试/退避（仅对可重试错误）；排队超时/中止不重试。
 * 注意：调用方负责 release（在 finally 里）。
 */
export async function acquireForAttempt(
  gate: LlmGate,
  ctx: LlmCallContext,
  signal?: AbortSignal,
): Promise<LlmLease> {
  return gate.acquire(ctx, signal);
}

export function computeRetryErrorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

export { sleep as sleepWithSignal };
