import { describe, expect, it, vi } from 'vitest';
import { wrapLanguageModel } from 'ai';
import {
  createLlmGate,
  LlmQueueTimeoutError,
  runWithLlmContext,
} from '@/agent/llm-gate';
import { createLlmGateMiddleware } from '@/agent/llm-gate-middleware';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function genResult() {
  return {
    content: [],
    finishReason: 'stop',
    usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    warnings: [],
  };
}

function makeModel(opts: { doGenerate?: any; doStream?: any }) {
  return {
    specificationVersion: 'v4',
    provider: 'fake',
    modelId: 'fake-model',
    supportedUrls: {},
    doGenerate: opts.doGenerate ?? (async () => genResult()),
    doStream: opts.doStream ?? (async () => ({ stream: new ReadableStream() })),
  } as any;
}

describe('LlmGate middleware —— wrapGenerate', () => {
  it('每次 doGenerate 先 acquire 再 release；并发受 gate 限制（max=1 → 串行）', async () => {
    const gate = createLlmGate({ maxConcurrency: 1, queueTimeoutMs: 1000, maxRetries: 0 });
    let active = 0;
    let maxActive = 0;
    const fake = makeModel({
      doGenerate: vi.fn(async () => {
        active++;
        maxActive = Math.max(maxActive, active);
        await sleep(20);
        active--;
        return genResult();
      }),
    });
    const model: any = wrapLanguageModel({ model: fake, middleware: createLlmGateMiddleware(gate) });
    const run = () =>
      runWithLlmContext({ sessionId: 's', label: 'main', priority: 'high' }, () =>
        model.doGenerate({} as any),
      );

    const p1 = run();
    await sleep(2);
    expect(gate.stats().inflight).toBe(1);
    const p2 = run();
    await sleep(2);
    expect(gate.stats().queueLength).toBe(1);

    await Promise.all([p1, p2]);
    expect(maxActive).toBe(1);
    expect(gate.stats().inflight).toBe(0);
    expect(gate.stats().counters.granted).toBe(2);
    expect(gate.stats().counters.released).toBe(2);
  });

  it('429 → 由 gate 重试（指数退避 + cooldown），成功后 inflight=0', async () => {
    const gate = createLlmGate({
      maxConcurrency: 1,
      queueTimeoutMs: 1000,
      maxRetries: 2,
      baseBackoffMs: 5,
      maxBackoffMs: 20,
      rateLimitCooldownMs: 20,
      circuitFailureThreshold: 99,
    });
    let n = 0;
    const fake = makeModel({
      doGenerate: vi.fn(async () => {
        if (n++ === 0) {
          const e: any = new Error('rate limited');
          e.statusCode = 429;
          throw e;
        }
        return genResult();
      }),
    });
    const model: any = wrapLanguageModel({ model: fake, middleware: createLlmGateMiddleware(gate) });
    const out = await runWithLlmContext({ label: 't' }, () => model.doGenerate({} as any));
    expect(out.finishReason).toBe('stop');
    expect(fake.doGenerate).toHaveBeenCalledTimes(2);
    expect(gate.stats().counters.retries).toBe(1);
    expect(gate.stats().counters.rateLimitErrors).toBe(1);
    expect(gate.stats().inflight).toBe(0);
  });

  it('400 不重试；重试次数耗尽后抛错', async () => {
    const gate = createLlmGate({
      maxConcurrency: 1,
      queueTimeoutMs: 500,
      maxRetries: 1,
      baseBackoffMs: 2,
      maxBackoffMs: 5,
      circuitFailureThreshold: 99,
    });
    const bad = Object.assign(new Error('bad request'), { statusCode: 400 });
    const fake = makeModel({ doGenerate: vi.fn(async () => { throw bad; }) });
    const model: any = wrapLanguageModel({ model: fake, middleware: createLlmGateMiddleware(gate) });
    await expect(
      runWithLlmContext({ label: 't' }, () => model.doGenerate({} as any)),
    ).rejects.toThrow('bad request');
    expect(fake.doGenerate).toHaveBeenCalledTimes(1);

    // 500 可重试：maxRetries=1 → 共 2 次
    const gate2 = createLlmGate({
      maxConcurrency: 1,
      queueTimeoutMs: 500,
      maxRetries: 1,
      baseBackoffMs: 2,
      maxBackoffMs: 5,
      circuitFailureThreshold: 99,
    });
    const err500 = Object.assign(new Error('server error'), { statusCode: 500 });
    const fake2 = makeModel({ doGenerate: vi.fn(async () => { throw err500; }) });
    const model2: any = wrapLanguageModel({ model: fake2, middleware: createLlmGateMiddleware(gate2) });
    await expect(
      runWithLlmContext({ label: 't' }, () => model2.doGenerate({} as any)),
    ).rejects.toThrow('server error');
    expect(fake2.doGenerate).toHaveBeenCalledTimes(2);
    expect(gate2.stats().inflight).toBe(0);
  });

  it('排队超时（LlmQueueTimeoutError）不重试', async () => {
    const gate = createLlmGate({
      maxConcurrency: 1,
      queueTimeoutMs: 30,
      maxRetries: 2,
      circuitFailureThreshold: 99,
    });
    const hold = await gate.acquire({ label: 'hold' });
    const fake = makeModel({ doGenerate: vi.fn(async () => genResult()) });
    const model: any = wrapLanguageModel({ model: fake, middleware: createLlmGateMiddleware(gate) });
    await expect(
      runWithLlmContext({ label: 'waiter' }, () => model.doGenerate({} as any)),
    ).rejects.toBeInstanceOf(LlmQueueTimeoutError);
    expect(fake.doGenerate).not.toHaveBeenCalled();
    hold.release();
  });
});

describe('LlmGate middleware —— wrapStream（租约 = 每个 HTTP 步）', () => {
  it('doStream 返回流后租约保持；流读完后释放', async () => {
    const gate = createLlmGate({ maxConcurrency: 1, queueTimeoutMs: 1000, maxRetries: 0 });
    let ctrl: any;
    const raw = new ReadableStream({
      start(c) {
        ctrl = c;
      },
    });
    const fake = makeModel({ doStream: vi.fn(async () => ({ stream: raw })) });
    const model: any = wrapLanguageModel({ model: fake, middleware: createLlmGateMiddleware(gate) });

    const res = await runWithLlmContext({ sessionId: 's', label: 'main' }, () =>
      model.doStream({} as any),
    );
    expect(gate.stats().inflight).toBe(1);

    const reader = res.stream.getReader();
    ctrl.enqueue({ type: 'text-delta', text: 'hi' });
    const a = await reader.read();
    expect(a.done).toBe(false);
    expect(gate.stats().inflight).toBe(1); // 流还开着 → 租约还在

    ctrl.close();
    const b = await reader.read();
    expect(b.done).toBe(true);
    expect(gate.stats().inflight).toBe(0);
  });

  it('消费者 cancel → 释放租约', async () => {
    const gate = createLlmGate({ maxConcurrency: 1, queueTimeoutMs: 1000, maxRetries: 0 });
    const raw = new ReadableStream({ start() {} });
    const fake = makeModel({ doStream: vi.fn(async () => ({ stream: raw })) });
    const model: any = wrapLanguageModel({ model: fake, middleware: createLlmGateMiddleware(gate) });
    const res = await runWithLlmContext({ label: 'main' }, () => model.doStream({} as any));
    expect(gate.stats().inflight).toBe(1);
    const reader = res.stream.getReader();
    await reader.cancel('user aborted');
    expect(gate.stats().inflight).toBe(0);
  });

  it('流中途出错 → 释放租约', async () => {
    const gate = createLlmGate({ maxConcurrency: 1, queueTimeoutMs: 1000, maxRetries: 0 });
    let ctrl: any;
    const raw = new ReadableStream({
      start(c) {
        ctrl = c;
      },
    });
    const fake = makeModel({ doStream: vi.fn(async () => ({ stream: raw })) });
    const model: any = wrapLanguageModel({ model: fake, middleware: createLlmGateMiddleware(gate) });
    const res = await runWithLlmContext({ label: 'main' }, () => model.doStream({} as any));
    const reader = res.stream.getReader();
    ctrl.error(new Error('stream boom'));
    await expect(reader.read()).rejects.toThrow('stream boom');
    expect(gate.stats().inflight).toBe(0);
  });

  it('doStream 抛 500（尚未返回流）→ 重试一次后成功', async () => {
    const gate = createLlmGate({
      maxConcurrency: 1,
      queueTimeoutMs: 500,
      maxRetries: 1,
      baseBackoffMs: 2,
      maxBackoffMs: 5,
      circuitFailureThreshold: 99,
    });
    let n = 0;
    const fake = makeModel({
      doStream: vi.fn(async () => {
        if (n++ === 0) {
          const e: any = new Error('upstream 500');
          e.statusCode = 500;
          throw e;
        }
        return { stream: new ReadableStream({ start(c) { c.close(); } }) };
      }),
    });
    const model: any = wrapLanguageModel({ model: fake, middleware: createLlmGateMiddleware(gate) });
    const res = await runWithLlmContext({ label: 't' }, () => model.doStream({} as any));
    expect(fake.doStream).toHaveBeenCalledTimes(2);
    expect(gate.stats().counters.retries).toBe(1);
    const reader = res.stream.getReader();
    const { done } = await reader.read();
    expect(done).toBe(true);
    expect(gate.stats().inflight).toBe(0);
  });

  it('多步 streamText 场景：租约只覆盖每一步的 doStream（两次 doStream 两次 acquire）', async () => {
    const gate = createLlmGate({ maxConcurrency: 1, queueTimeoutMs: 1000, maxRetries: 0 });
    const fake = makeModel({
      doStream: vi.fn(async () => ({
        stream: new ReadableStream({
          start(c) {
            c.close();
          },
        }),
      })),
    });
    const model: any = wrapLanguageModel({ model: fake, middleware: createLlmGateMiddleware(gate) });
    const call = async () => {
      const res = await runWithLlmContext({ sessionId: 's', label: 'coder' }, () =>
        model.doStream({} as any),
      );
      const reader = res.stream.getReader();
      await reader.read();
    };
    await call();
    expect(gate.stats().counters.granted).toBe(1);
    expect(gate.stats().inflight).toBe(0);
    await call();
    expect(gate.stats().counters.granted).toBe(2);
    expect(gate.stats().inflight).toBe(0);
  });
});
