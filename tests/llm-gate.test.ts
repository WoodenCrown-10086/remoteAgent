import { describe, expect, it } from 'vitest';
import {
  createLlmGate,
  LlmQueueTimeoutError,
  isRetryableLlmError,
  backoffDelayMs,
  runWithLlmContext,
  currentLlmContext,
} from '@/agent/llm-gate';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('LlmGate —— 并发槽位', () => {
  it('maxConcurrency：同时最多 N 个租约，释放后放行等待者', async () => {
    const gate = createLlmGate({
      maxConcurrency: 2,
      sessionMaxConcurrency: 10,
      queueTimeoutMs: 5000,
    });
    const l1 = await gate.acquire({ sessionId: 's1', label: 'a' });
    const l2 = await gate.acquire({ sessionId: 's1', label: 'b' });
    expect(gate.stats().inflight).toBe(2);

    let resolved = false;
    const p3 = gate.acquire({ sessionId: 's1', label: 'c' }).then((l) => {
      resolved = true;
      return l;
    });
    await sleep(10);
    expect(resolved).toBe(false);
    expect(gate.stats().queueLength).toBe(1);

    l1.release();
    const l3 = await p3;
    expect(resolved).toBe(true);
    expect(gate.stats().inflight).toBe(2);
    expect(l3.waitedMs).toBeGreaterThanOrEqual(0);

    l2.release();
    l3.release();
    expect(gate.stats().inflight).toBe(0);
    expect(gate.stats().counters.granted).toBe(3);
    expect(gate.stats().counters.released).toBe(3);
  });

  it('session 上限：同 session 超出上限要等，另一个 session 不会被堵', async () => {
    const gate = createLlmGate({
      maxConcurrency: 4,
      sessionMaxConcurrency: 2,
      queueTimeoutMs: 5000,
    });
    const a1 = await gate.acquire({ sessionId: 'A' });
    const a2 = await gate.acquire({ sessionId: 'A' });
    const pA3 = gate.acquire({ sessionId: 'A', label: 'A3' });
    await sleep(5);
    expect(gate.stats().queueLength).toBe(1);

    // B 入队后被立刻放行（A 被 session 上限挡住，不阻塞 B）
    const b1 = await gate.acquire({ sessionId: 'B', label: 'B1' });
    expect(b1.sessionId).toBe('B');
    expect(gate.stats().inflight).toBe(3);

    a1.release();
    const a3 = await pA3;
    expect(a3.sessionId).toBe('A');
    expect(gate.stats().inflight).toBe(3);

    a2.release();
    a3.release();
    b1.release();
    expect(gate.stats().inflight).toBe(0);
  });

  it('release 幂等：重复 release 不多扣 / 不报错', async () => {
    const gate = createLlmGate({ maxConcurrency: 1, queueTimeoutMs: 5000 });
    const l = await gate.acquire({});
    l.release();
    l.release();
    l.release();
    expect(gate.stats().inflight).toBe(0);
    expect(gate.stats().counters.released).toBe(1);
  });
});

describe('LlmGate —— 优先级 / 老化 / 低优预留', () => {
  it('同级 FIFO；normal 优先于 low', async () => {
    const gate = createLlmGate({
      maxConcurrency: 1,
      sessionMaxConcurrency: 10,
      lowReservedSlots: 0,
      queueTimeoutMs: 5000,
    });
    const hold = await gate.acquire({ label: 'hold' });
    const pLow = gate.acquire({ priority: 'low', label: 'low' });
    await sleep(3);
    const pNormal = gate.acquire({ priority: 'normal', label: 'normal' });
    await sleep(3);
    hold.release();

    const first = await pNormal;
    expect(first.label).toBe('normal');
    first.release(); // 释放后 low 才能拿到
    const second = await pLow;
    expect(second.label).toBe('low');
    second.release();
  });

  it('老化：等得足够久的 low 能反超新来的 high（防饿死）', async () => {
    const gate = createLlmGate({
      maxConcurrency: 1,
      sessionMaxConcurrency: 10,
      lowReservedSlots: 0,
      agingMs: 20,
      queueTimeoutMs: 5000,
    });
    const hold = await gate.acquire({ label: 'hold' });
    const pLow = gate.acquire({ priority: 'low', label: 'old-low' });
    await sleep(70); // low 等了 70ms → 有效优先级 0 + 70/20 = 3.5
    const pHigh = gate.acquire({ priority: 'high', label: 'new-high' }); // 2 + 0
    hold.release();

    const first = await Promise.race([pLow, pHigh]);
    expect(first.label).toBe('old-low');
    first.release();
    const second = await pHigh;
    expect(second.label).toBe('new-high');
    second.release();
  });

  it('低优先级预留：normal 占满后被挡，释放一个才放行 low', async () => {
    const gate = createLlmGate({
      maxConcurrency: 3,
      sessionMaxConcurrency: 10,
      lowReservedSlots: 1,
      queueTimeoutMs: 5000,
    });
    const n1 = await gate.acquire({ label: 'n1' });
    const n2 = await gate.acquire({ label: 'n2' });
    let lowDone = false;
    const pLow = gate.acquire({ priority: 'low', label: 'low' }).then((l) => {
      lowDone = true;
      return l;
    });
    await sleep(15);
    expect(lowDone).toBe(false); // inflight=2 >= 3-1 → 低优被挡
    expect(gate.stats().queueLength).toBe(1);

    n1.release(); // inflight=1 < 2 → 放行 low
    const low = await pLow;
    expect(lowDone).toBe(true);
    expect(gate.stats().inflight).toBe(2);

    n2.release();
    low.release();
    expect(gate.stats().inflight).toBe(0);
  });
});

describe('LlmGate —— 超时 / 取消 / TTL', () => {
  it('排队超时 → LlmQueueTimeoutError，队列清空', async () => {
    const gate = createLlmGate({ maxConcurrency: 1, queueTimeoutMs: 40 });
    const hold = await gate.acquire({});
    await expect(gate.acquire({ label: 't' })).rejects.toBeInstanceOf(LlmQueueTimeoutError);
    const s = gate.stats();
    expect(s.counters.queueTimeouts).toBe(1);
    expect(s.queueLength).toBe(0);
    hold.release();
    // 超时后槽位还能正常用
    const l = await gate.acquire({});
    l.release();
  });

  it('AbortSignal 取消排队 → reject，不入队残留', async () => {
    const gate = createLlmGate({ maxConcurrency: 1, queueTimeoutMs: 5000 });
    const hold = await gate.acquire({});
    const ac = new AbortController();
    const p = gate.acquire({ label: 'aborted' }, ac.signal);
    await sleep(5);
    expect(gate.stats().queueLength).toBe(1);
    ac.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(gate.stats().queueLength).toBe(0);
    expect(gate.stats().counters.aborted).toBe(1);
    hold.release();
  });

  it('lease TTL 兜底回收（忘记 release）', async () => {
    const gate = createLlmGate({ maxConcurrency: 1, leaseTtlMs: 30, queueTimeoutMs: 5000 });
    const l = await gate.acquire({ label: 'forgot' });
    expect(gate.stats().inflight).toBe(1);
    await sleep(60);
    expect(gate.stats().inflight).toBe(0);
    expect(gate.stats().counters.leaseTtlReclaimed).toBe(1);
    l.release(); // 幂等
    expect(gate.stats().counters.released).toBe(1);
  });
});

describe('LlmGate —— 429 cooldown / 熔断', () => {
  it('429 → 全局 cooldown：acquire 等冷却结束后才放行', async () => {
    const gate = createLlmGate({
      maxConcurrency: 2,
      rateLimitCooldownMs: 50,
      circuitFailureThreshold: 99,
      queueTimeoutMs: 2000,
    });
    gate.noteProviderError({ statusCode: 429 });
    expect(gate.stats().cooldownRemainingMs).toBeGreaterThan(0);
    const t0 = Date.now();
    const l = await gate.acquire({});
    expect(Date.now() - t0).toBeGreaterThanOrEqual(35);
    expect(gate.stats().counters.rateLimitErrors).toBe(1);
    l.release();
  });

  it('连续失败达到阈值 → 熔断一段时间；noteSuccess 清零', async () => {
    const gate = createLlmGate({
      maxConcurrency: 2,
      circuitFailureThreshold: 2,
      circuitOpenMs: 50,
      queueTimeoutMs: 2000,
    });
    gate.noteProviderError({ statusCode: 500 });
    expect(gate.stats().circuitOpenRemainingMs).toBe(0);
    gate.noteProviderError({ statusCode: 500 });
    expect(gate.stats().circuitOpenRemainingMs).toBeGreaterThan(0);
    const t0 = Date.now();
    const l = await gate.acquire({});
    expect(Date.now() - t0).toBeGreaterThanOrEqual(30);
    l.release();
    gate.noteSuccess();
    expect(gate.stats().circuitOpenRemainingMs).toBe(0);
  });
});

describe('LlmGate —— 错误分类 & 退避', () => {
  it('可重试：429 / 5xx / 408 / 网络错误；不可重试：4xx / 超时 / Abort', () => {
    expect(isRetryableLlmError({ statusCode: 429 })).toBe(true);
    expect(isRetryableLlmError({ statusCode: 500 })).toBe(true);
    expect(isRetryableLlmError({ statusCode: 408 })).toBe(true);
    expect(isRetryableLlmError({ statusCode: 400 })).toBe(false);
    expect(isRetryableLlmError({ statusCode: 401 })).toBe(false);
    expect(isRetryableLlmError({ statusCode: 403 })).toBe(false);
    expect(isRetryableLlmError({ code: 'ECONNRESET' })).toBe(true);
    expect(isRetryableLlmError({ name: 'TypeError', message: 'fetch failed' })).toBe(true);
    expect(isRetryableLlmError(new LlmQueueTimeoutError('x'))).toBe(false);
    expect(isRetryableLlmError({ name: 'AbortError' })).toBe(false);
  });

  it('backoff：优先 Retry-After，否则指数退避 + 抖动', () => {
    const cfg = { baseBackoffMs: 100, maxBackoffMs: 1000 };
    // Retry-After 会按 maxBackoffMs 截断
    expect(backoffDelayMs({ responseHeaders: { 'retry-after': '2' } }, 0, cfg)).toBe(1000);
    expect(
      backoffDelayMs({ responseHeaders: { 'retry-after': '2' } }, 0, {
        baseBackoffMs: 100,
        maxBackoffMs: 5000,
      }),
    ).toBe(2000);
    const d0 = backoffDelayMs({}, 0, cfg);
    expect(d0).toBeGreaterThanOrEqual(100);
    expect(d0).toBeLessThanOrEqual(120);
    expect(backoffDelayMs({}, 5, cfg)).toBeLessThanOrEqual(1200);
  });
});

describe('AsyncLocalStorage 调用上下文', () => {
  it('runWithLlmContext 内读得到，外面是空对象', async () => {
    expect(currentLlmContext()).toEqual({});
    const got = await runWithLlmContext(
      { sessionId: 'S', label: 'main', priority: 'high' },
      async () => {
        await sleep(1);
        return currentLlmContext();
      },
    );
    expect(got).toEqual({ sessionId: 'S', label: 'main', priority: 'high' });
    expect(currentLlmContext()).toEqual({});
  });
});
