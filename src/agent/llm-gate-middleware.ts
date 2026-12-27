import type { LanguageModelMiddleware } from 'ai';
import {
  llmGate,
  currentLlmContext,
  isRetryableLlmError,
  backoffDelayMs,
  sleepWithSignal,
  type LlmGate,
  type LlmLease,
} from './llm-gate';

/**
 * LlmGate 的 AI SDK middleware。
 *
 * 把它套在任何 LanguageModel 外面（createDeepseek 返回的模型），
 * 每次真实 doGenerate / doStream（= 每次 HTTP 模型请求 / streamText 的每个 step）
 * 会自动：
 *   - 从 AsyncLocalStorage 读 { sessionId, label, priority }
 *   - 向 gate 申请槽位（排队 / 优先级 / 超时）
 *   - 请求成功/失败后记录，429 触发 cooldown
 *   - 重试可重试错误（指数退避 + 抖动；流式只在「尚未返回流」前重试）
 *   - 流结束 / 出错 / 取消时释放租约
 *
 * 注意：streamText 的每一步都会单独触发一次 doStream → 租约只覆盖那一步的 HTTP 请求，
 * 不覆盖工具执行时间。
 */
export function createLlmGateMiddleware(gate: LlmGate = llmGate): LanguageModelMiddleware {
  const cfg = gate.config;

  async function generateWithRetry(
    doGenerate: () => PromiseLike<any>,
    signal?: AbortSignal,
  ): Promise<any> {
    const ctx = currentLlmContext();
    let lastErr: unknown;
    for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
      let lease: LlmLease | null = null;
      try {
        lease = await gate.acquire(ctx, signal);
        const out = await doGenerate();
        gate.noteSuccess();
        return out;
      } catch (e) {
        lastErr = e;
        if (lease) gate.noteProviderError(e);
        if (lease && attempt < cfg.maxRetries && isRetryableLlmError(e) && !signal?.aborted) {
          lease.release();
          lease = null;
          gate.noteRetry();
          await sleepWithSignal(backoffDelayMs(e, attempt, cfg), signal);
          continue;
        }
        throw e;
      } finally {
        lease?.release();
      }
    }
    throw lastErr;
  }

  async function streamWithRetry(
    doStream: () => PromiseLike<any>,
    signal?: AbortSignal,
  ): Promise<any> {
    const ctx = currentLlmContext();
    let lastErr: unknown;
    for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
      let lease: LlmLease | null = null;
      try {
        lease = await gate.acquire(ctx, signal);
        const result = await doStream();
        gate.noteSuccess();
        // 拿流之后：租约保持到流被消费完 / 出错 / 取消
        const stream = wrapStreamWithRelease(result.stream, lease);
        lease = null; // 所有权交给 stream 包装
        return { ...result, stream };
      } catch (e) {
        lastErr = e;
        if (lease) {
          gate.noteProviderError(e);
          lease.release();
          if (attempt < cfg.maxRetries && isRetryableLlmError(e) && !signal?.aborted) {
            lease = null;
            gate.noteRetry();
            await sleepWithSignal(backoffDelayMs(e, attempt, cfg), signal);
            continue;
          }
        }
        throw e;
      }
    }
    throw lastErr;
  }

  return {
    specificationVersion: 'v4',
    wrapGenerate: async ({ doGenerate, params }) => {
      const signal = (params as any)?.abortSignal as AbortSignal | undefined;
      return generateWithRetry(doGenerate, signal);
    },
    wrapStream: async ({ doStream, params }) => {
      const signal = (params as any)?.abortSignal as AbortSignal | undefined;
      return streamWithRetry(doStream, signal);
    },
  };
}

/** 默认单例（createDeepseek 使用）；测试可 createLlmGateMiddleware(fakeGate) */
export const defaultLlmGateMiddleware: LanguageModelMiddleware = createLlmGateMiddleware();

/**
 * 包一层 ReadableStream：原流读完 / 出错 / 被取消 → release 租约（幂等）。
 */
export function wrapStreamWithRelease(
  stream: ReadableStream<any>,
  lease: LlmLease,
): ReadableStream<any> {
  const reader = stream.getReader();
  let released = false;
  const finish = () => {
    if (released) return;
    released = true;
    try {
      lease.release();
    } catch {
      /* ignore */
    }
  };
  return new ReadableStream<any>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          finish();
          controller.close();
          return;
        }
        controller.enqueue(value);
      } catch (e) {
        finish();
        controller.error(e);
      }
    },
    async cancel(reason) {
      finish();
      try {
        await reader.cancel(reason);
      } catch {
        /* ignore */
      }
    },
  });
}
